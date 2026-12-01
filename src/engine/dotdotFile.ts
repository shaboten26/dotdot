import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type {
  AnimationTag,
  CelBufferRecord,
  CelBufferRuntime,
  CelMap,
  FrameMeta,
  LayerMeta,
  LayerPixelRecord,
  LayerRuntime,
  PlaybackDirection,
  ProjectHistoryRecord,
  ProjectPalette,
  ProjectRecord,
} from '../types'
import { APP_VERSION, DotDotDatabase, db } from '../db/database'
import { encodeHistoryStack } from '../db/envPack'
import {
  exportSingleProjectBundleBytes,
  importSingleProjectBundleBytes,
  SINGLE_ARTWORK_BUNDLE_FORMAT,
  SINGLE_ARTWORK_BUNDLE_VERSION,
  type SingleArtworkBundleManifest,
} from '../webrtc/projectBundle'
import { exportCompositePngBytes, MAX_LAYERS } from './compositor'
import { normalizeProjectPalette } from './indexedPalette'
import { createPixelBuffer, MAX_CANVAS_SIZE, normalizeLayerGeometry } from './pixelBuffer'
import {
  DEFAULT_FRAME_DURATION_MS,
  normalizeAnimationTags,
  projectFrameLayers,
} from './animation'
import { countRasterLayers, isGroupLayer, normalizeLayerTreeOrder } from './layerGroup'
import { generateId } from '../utils/id'

/**
 * 8-byte ASCII magic signature for native `.dotdot` single-artwork files (`DOTDOT01`).
 */
export const DOTDOT_MAGIC_TEXT = 'DOTDOT01'
export const DOTDOT_MAGIC_BYTES = new Uint8Array([
  0x44, 0x4f, 0x54, 0x44, 0x4f, 0x54, 0x30, 0x31,
])

export interface DotdotFileInspection {
  projectName: string
  width: number
  height: number
  layerCount: number
  groupCount: number
  frameCount: number
  paletteColorCount: number
  tagCount: number
  tagNames: string[]
  undoCount: number
  redoCount: number
  fitsCanvasLimit: boolean
}

export function isDotdotFileBytes(bytes: Uint8Array): boolean {
  if (!bytes || bytes.byteLength < DOTDOT_MAGIC_BYTES.byteLength + 22) {
    return false
  }
  for (let i = 0; i < DOTDOT_MAGIC_BYTES.byteLength; i++) {
    if (bytes[i] !== DOTDOT_MAGIC_BYTES[i]) return false
  }
  return true
}

function wrapZipWithDotdotMagic(zipBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(DOTDOT_MAGIC_BYTES.byteLength + zipBytes.byteLength)
  out.set(DOTDOT_MAGIC_BYTES, 0)
  out.set(zipBytes, DOTDOT_MAGIC_BYTES.byteLength)
  return out
}

function unwrapDotdotZipPayload(fileBytes: Uint8Array): Uint8Array {
  if (isDotdotFileBytes(fileBytes)) {
    return fileBytes.subarray(DOTDOT_MAGIC_BYTES.byteLength)
  }
  // Also tolerate raw single-project ZIP archives if renamed to `.dotdot`
  if (
    fileBytes.byteLength >= 22 &&
    fileBytes[0] === 0x50 &&
    fileBytes[1] === 0x4b
  ) {
    return fileBytes
  }
  throw new Error('INVALID_DOTDOT_FILE: Invalid .dotdot file header')
}

/**
 * Export a persisted project from IndexedDB as a `.dotdot` binary (`DOTDOT01` + compressed single-artwork archive),
 * preserving layers, layer groups, 1-byte indexed cels & linked cels, palette, animation tags, and Undo/Redo history!
 */
export async function exportDotdotFileFromDb(
  projectId: string,
  targetDb: DotDotDatabase = db
): Promise<Uint8Array> {
  const { bundleBytes } = await exportSingleProjectBundleBytes(projectId, targetDb)
  return wrapZipWithDotdotMagic(bundleBytes)
}

export interface ExportDotdotRuntimeOptions {
  projectName: string
  width: number
  height: number
  palette: ProjectPalette
  layers: readonly LayerRuntime[]
  layerMetas?: readonly LayerMeta[]
  frames?: readonly FrameMeta[]
  cels?: CelMap
  celBuffers?: Readonly<Record<string, CelBufferRuntime>>
  activeLayerId?: string
  activeFrameId?: string
  selectedColorIndex?: number
  defaultFrameDurationMs?: number
  playbackDirection?: PlaybackDirection
  loopPlayback?: boolean
  tags?: readonly AnimationTag[]
  showAnimationTags?: boolean
  activeTagId?: string | null
  history?: Pick<ProjectHistoryRecord, 'undoStack' | 'redoStack'>
}

/**
 * Synchronous in-memory `.dotdot` encoder from runtime editor / viewer state.
 */
export function encodeDotdotFileFromRuntime(
  options: ExportDotdotRuntimeOptions
): Uint8Array {
  const {
    projectName,
    width,
    height,
    palette,
    layers,
    layerMetas,
    frames: rawFrames,
    cels: rawCels,
    celBuffers: rawCelBuffers,
    activeLayerId,
    activeFrameId,
    selectedColorIndex = 0,
    defaultFrameDurationMs = DEFAULT_FRAME_DURATION_MS,
    playbackDirection = 'forward',
    loopPlayback = true,
    tags,
    showAnimationTags,
    activeTagId,
    history,
  } = options

  const normPalette = normalizeProjectPalette(palette)
  const sourceMetas = normalizeLayerTreeOrder(layerMetas ?? layers)
  const runtimeById = new Map(layers.map((l) => [l.id, l]))

  const frames: FrameMeta[] =
    rawFrames && rawFrames.length > 0
      ? [...rawFrames]
      : [{ id: 'frame-1', durationMs: defaultFrameDurationMs }]

  const cels: CelMap = rawCels ? { ...rawCels } : {}
  const celBuffers: Record<string, CelBufferRuntime> = {}
  if (rawCelBuffers) {
    for (const [cid, cb] of Object.entries(rawCelBuffers)) {
      celBuffers[cid] = {
        ...cb,
        data: new Uint8Array(cb.data),
      }
    }
  }

  // Ensure single-frame runtime exports populate frame-1 cels if `rawCels` was empty
  if (Object.keys(cels).length === 0) {
    const f0Id = frames[0]!.id
    for (const lm of sourceMetas) {
      if (isGroupLayer(lm)) continue
      const rt = runtimeById.get(lm.id)
      const cid = `cel-${lm.id}-f0`
      const dw = rt?.dataWidth ?? lm.dataWidth ?? width
      const dh = rt?.dataHeight ?? lm.dataHeight ?? height
      celBuffers[cid] = {
        id: cid,
        offsetX: rt?.offsetX ?? lm.offsetX ?? 0,
        offsetY: rt?.offsetY ?? lm.offsetY ?? 0,
        dataWidth: dw,
        dataHeight: dh,
        data: rt?.data ? new Uint8Array(rt.data) : createPixelBuffer(dw, dh),
      }
      cels[`${lm.id}:${f0Id}`] = { kind: 'cel', celId: cid }
    }
  }

  const normalizedTags = normalizeAnimationTags(tags, frames.length)
  const zipEntries: Zippable = {}

  const normalizedLayersMeta: LayerMeta[] = sourceMetas.map((lm) => {
    if (isGroupLayer(lm)) {
      const groupBuf = createPixelBuffer(1, 1)
      zipEntries[`layers/${lm.id}.bin`] = groupBuf
      return {
        ...lm,
        kind: 'group',
        offsetX: 0,
        offsetY: 0,
        dataWidth: 1,
        dataHeight: 1,
      }
    }
    const rt = runtimeById.get(lm.id)
    const dw = rt?.dataWidth ?? lm.dataWidth ?? width
    const dh = rt?.dataHeight ?? lm.dataHeight ?? height
    const ox = rt?.offsetX ?? lm.offsetX ?? 0
    const oy = rt?.offsetY ?? lm.offsetY ?? 0
    const raw =
      rt?.data && rt.data.byteLength === dw * dh
        ? new Uint8Array(rt.data)
        : createPixelBuffer(dw, dh)
    zipEntries[`layers/${lm.id}.bin`] = raw
    return {
      ...lm,
      kind: 'layer',
      offsetX: ox,
      offsetY: oy,
      dataWidth: dw,
      dataHeight: dh,
    }
  })

  const celEntries = Object.values(celBuffers)
  if (celEntries.length > 0) {
    const celManifest = celEntries.map((cb) => {
      zipEntries[`cels/${cb.id}.bin`] = new Uint8Array(cb.data)
      return {
        celId: cb.id,
        offsetX: cb.offsetX,
        offsetY: cb.offsetY,
        dataWidth: cb.dataWidth,
        dataHeight: cb.dataHeight,
      }
    })
    zipEntries['cels/manifest.json'] = strToU8(JSON.stringify(celManifest))
  }

  const undoStack = history?.undoStack ?? []
  const redoStack = history?.redoStack ?? []
  zipEntries['history/undo.bin'] = encodeHistoryStack(undoStack)
  zipEntries['history/redo.bin'] = encodeHistoryStack(redoStack)

  const now = Date.now()
  const serializableProject = {
    id: generateId('proj'),
    name: projectName.trim() || 'dotdot Artwork',
    width,
    height,
    pixelFormat: 'indexed-v1' as const,
    layers: normalizedLayersMeta,
    activeLayerId:
      activeLayerId ??
      (
        normalizedLayersMeta.find((l) => !isGroupLayer(l)) ??
        normalizedLayersMeta[0]
      )?.id ??
      'layer-1',
    frames,
    cels,
    activeFrameId: activeFrameId ?? frames[0]!.id,
    defaultFrameDurationMs,
    playbackDirection,
    loopPlayback,
    tags: normalizedTags,
    showAnimationTags: Boolean(showAnimationTags ?? normalizedTags.length > 0),
    activeTagId: activeTagId ?? null,
    palette: normPalette,
    selectedColorIndex:
      selectedColorIndex === -1
        ? -1
        : Math.max(0, Math.min(normPalette.colors.length - 1, Math.trunc(selectedColorIndex))),
    createdAt: now,
    updatedAt: now,
    appVersion: APP_VERSION,
  }

  zipEntries['project.json'] = strToU8(JSON.stringify(serializableProject))

  const manifest: SingleArtworkBundleManifest = {
    format: SINGLE_ARTWORK_BUNDLE_FORMAT,
    version: SINGLE_ARTWORK_BUNDLE_VERSION,
    exportedAt: now,
    counts: {
      layers: normalizedLayersMeta.length,
      cels: celEntries.length,
      undoEntries: undoStack.length,
      redoEntries: redoStack.length,
    },
  }
  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest))

  const zipBytes = zipSync(zipEntries, { level: 6 })
  return wrapZipWithDotdotMagic(zipBytes)
}

/**
 * Fast metadata inspection of a `.dotdot` file for `UnifiedImportModal` preview & validation.
 */
export function inspectDotdotFileBytes(
  fileBytes: Uint8Array
): DotdotFileInspection {
  const zipPayload = unwrapDotdotZipPayload(fileBytes)
  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(zipPayload)
  } catch {
    throw new Error('INVALID_DOTDOT_FILE: Failed to decompress .dotdot archive')
  }

  const manifestRaw = files['manifest.json']
  const projectRaw = files['project.json']
  if (!manifestRaw || !projectRaw) {
    throw new Error('INVALID_DOTDOT_FILE: Missing manifest or project metadata')
  }

  let manifest: SingleArtworkBundleManifest
  try {
    manifest = JSON.parse(
      strFromU8(manifestRaw)
    ) as SingleArtworkBundleManifest
  } catch {
    throw new Error('INVALID_DOTDOT_FILE: Corrupted manifest JSON')
  }
  if (!manifest || manifest.format !== SINGLE_ARTWORK_BUNDLE_FORMAT) {
    throw new Error('INVALID_DOTDOT_FILE: Unrecognized .dotdot manifest format')
  }
  if (
    typeof manifest.version !== 'number' ||
    manifest.version > SINGLE_ARTWORK_BUNDLE_VERSION
  ) {
    throw new Error(
      `UNSUPPORTED_DOTDOT_VERSION: Future .dotdot version (${String(manifest.version)})`
    )
  }
  if (manifest.version < 1) {
    throw new Error(
      `UNSUPPORTED_DOTDOT_VERSION: Legacy .dotdot version (${String(manifest.version)})`
    )
  }

  let parsedProj: Omit<ProjectRecord, 'thumbnailPng'>
  try {
    parsedProj = JSON.parse(strFromU8(projectRaw)) as Omit<
      ProjectRecord,
      'thumbnailPng'
    >
  } catch {
    throw new Error('INVALID_DOTDOT_FILE: Corrupted project metadata JSON')
  }
  if (
    !parsedProj ||
    typeof parsedProj.width !== 'number' ||
    typeof parsedProj.height !== 'number' ||
    !Number.isInteger(parsedProj.width) ||
    !Number.isInteger(parsedProj.height) ||
    parsedProj.width < 1 ||
    parsedProj.height < 1 ||
    !Array.isArray(parsedProj.layers) ||
    parsedProj.layers.length < 1 ||
    countRasterLayers(parsedProj.layers) > MAX_LAYERS
  ) {
    throw new Error('INVALID_DOTDOT_FILE: Invalid project structure')
  }

  const fitsCanvasLimit =
    parsedProj.width >= 1 &&
    parsedProj.width <= MAX_CANVAS_SIZE &&
    parsedProj.height >= 1 &&
    parsedProj.height <= MAX_CANVAS_SIZE

  const groupCount = parsedProj.layers.filter((l) => isGroupLayer(l)).length
  const rasterCount = parsedProj.layers.length - groupCount
  const frameCount =
    Array.isArray(parsedProj.frames) && parsedProj.frames.length > 0
      ? parsedProj.frames.length
      : 1
  const normPal = normalizeProjectPalette(parsedProj.palette)
  const tags = normalizeAnimationTags(parsedProj.tags, frameCount)

  // Suppress unused import lint while keeping parity with bundle types
  void (null as unknown as LayerPixelRecord | CelBufferRecord)
  void normalizeLayerGeometry
  void projectFrameLayers
  void exportCompositePngBytes

  return {
    projectName: (parsedProj.name || 'dotdot Artwork').trim(),
    width: parsedProj.width,
    height: parsedProj.height,
    layerCount: rasterCount,
    groupCount,
    frameCount,
    paletteColorCount: normPal.colors.length,
    tagCount: tags.length,
    tagNames: tags.map((t) => t.name),
    undoCount: manifest.counts?.undoEntries ?? 0,
    redoCount: manifest.counts?.redoEntries ?? 0,
    fitsCanvasLimit,
  }
}

/**
 * Import a `.dotdot` file into IndexedDB as a brand-new project (with optional name override),
 * preserving all layers, layer groups, cels, linked cels, palette, animation tags, and Undo/Redo history!
 */
export async function importDotdotFileBytes(
  fileBytes: Uint8Array,
  overrideName?: string,
  targetDb: DotDotDatabase = db
): Promise<ProjectRecord> {
  const zipPayload = unwrapDotdotZipPayload(fileBytes)
  const imported = await importSingleProjectBundleBytes(zipPayload, targetDb)
  const trimmed = overrideName?.trim()
  if (trimmed && trimmed !== imported.name) {
    const updated: ProjectRecord = {
      ...imported,
      name: trimmed,
    }
    await targetDb.projects.put(updated)
    return updated
  }
  return imported
}

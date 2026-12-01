import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type {
  CelBufferRecord,
  CelBufferRuntime,
  LayerMeta,
  LayerPixelRecord,
  LayerRuntime,
  ProjectHistoryRecord,
  ProjectRecord,
} from '../types'
import { DotDotDatabase, db } from '../db/database'
import { decodeHistoryStack, encodeHistoryStack } from '../db/envPack'
import {
  convertLegacyProjectDataToIndexed,
  isProjectAlreadyIndexed,
} from '../db/indexedMigration'
import { exportCompositePngBytes, MAX_LAYERS } from '../engine/compositor'
import { normalizeProjectPalette } from '../engine/indexedPalette'
import {
  createPixelBuffer,
  MAX_CANVAS_SIZE,
  normalizeLayerGeometry,
} from '../engine/pixelBuffer'
import {
  DEFAULT_FRAME_DURATION_MS,
  normalizeAnimationTags,
  projectFrameLayers,
} from '../engine/animation'
import { countRasterLayers, isGroupLayer, normalizeLayerTreeOrder } from '../engine/layerGroup'
import { generateId } from '../utils/id'

export const SINGLE_ARTWORK_BUNDLE_FORMAT = 'dotdot-single-artwork-bundle'
export const SINGLE_ARTWORK_BUNDLE_VERSION = 1

export interface SingleArtworkBundleManifest {
  format: typeof SINGLE_ARTWORK_BUNDLE_FORMAT
  version: typeof SINGLE_ARTWORK_BUNDLE_VERSION
  exportedAt: number
  counts: {
    layers: number
    cels: number
    undoEntries: number
    redoEntries: number
  }
}

interface EncodedCelGeometryMeta {
  celId: string
  offsetX: number
  offsetY: number
  dataWidth: number
  dataHeight: number
}

/**
 * Exports a single dotdot artwork — including all 1-byte indexed layer buffers,
 * animation cels (independent, linked, empty), full project palette (`colors`, `colorTable`, `displayOrder`),
 * AND complete Undo/Redo history stacks — into a self-contained compressed binary bundle (`Uint8Array`)
 * ready to be streamed peer-to-peer over a WebRTC `RTCDataChannel`.
 *
 * NOTE: This bundle NEVER touches the Cloudflare Worker or Durable Object; it flows strictly over P2P DataChannel.
 */
export async function exportSingleProjectBundleBytes(
  projectId: string,
  targetDb: DotDotDatabase = db
): Promise<{
  bundleBytes: Uint8Array
  projectName: string
  width: number
  height: number
  frameCount: number
}> {
  const snapshot = await targetDb.transaction(
    'r',
    [targetDb.projects, targetDb.layerPixels, targetDb.celBuffers, targetDb.histories],
    async () => {
      const proj = await targetDb.projects.get(projectId)
      if (!proj) throw new Error(`Project not found: ${projectId}`)
      const projLayers = await targetDb.layerPixels.where('projectId').equals(projectId).toArray()
      const projCels = await targetDb.celBuffers.where('projectId').equals(projectId).toArray()
      const hist: ProjectHistoryRecord = (await targetDb.histories.get(projectId)) ?? {
        projectId,
        undoStack: [],
        redoStack: [],
        updatedAt: proj.updatedAt,
      }
      return { proj, projLayers, projCels, hist }
    }
  )
  let { proj, projLayers, projCels, hist } = snapshot

  if (!isProjectAlreadyIndexed(proj, projLayers, projCels)) {
    const converted = convertLegacyProjectDataToIndexed({
      project: proj,
      layerPixels: projLayers,
      celBuffers: projCels,
      history: hist,
    })
    proj = converted.project
    projLayers = converted.layerPixels
    projCels = converted.celBuffers
    hist = converted.history
  }

  const pixelByLayerId = new Map<string, LayerPixelRecord>()
  for (const lp of projLayers) {
    pixelByLayerId.set(lp.layerId, lp)
  }

  const normalizedLayersMeta: LayerMeta[] = proj.layers.map((layerMeta) => {
    const row = pixelByLayerId.get(layerMeta.id)
    const dw = layerMeta.dataWidth ?? row?.dataWidth ?? proj.width
    const dh = layerMeta.dataHeight ?? row?.dataHeight ?? proj.height
    const ox = layerMeta.offsetX ?? row?.offsetX ?? 0
    const oy = layerMeta.offsetY ?? row?.offsetY ?? 0
    return {
      ...layerMeta,
      offsetX: ox,
      offsetY: oy,
      dataWidth: dw,
      dataHeight: dh,
    }
  })

  const zipEntries: Zippable = {}
  const { thumbnailPng: _thumb, migrationReport: _rep, ...serializableProject } =
    proj

  zipEntries['project.json'] = strToU8(
    JSON.stringify({
      ...serializableProject,
      pixelFormat: 'indexed-v1',
      palette: normalizeProjectPalette(proj.palette),
      layers: normalizedLayersMeta,
    })
  )

  for (const layerMeta of normalizedLayersMeta) {
    const row = pixelByLayerId.get(layerMeta.id)
    const w = layerMeta.dataWidth ?? proj.width
    const h = layerMeta.dataHeight ?? proj.height
    const expectedLen = w * h
    const raw =
      row?.data && row.data.byteLength === expectedLen
        ? row.data
        : createPixelBuffer(w, h)
    zipEntries[`layers/${layerMeta.id}.bin`] = new Uint8Array(raw)
  }

  if (projCels.length > 0) {
    const celManifest: EncodedCelGeometryMeta[] = []
    for (const celRow of projCels) {
      celManifest.push({
        celId: celRow.celId,
        offsetX: celRow.offsetX,
        offsetY: celRow.offsetY,
        dataWidth: celRow.dataWidth,
        dataHeight: celRow.dataHeight,
      })
      zipEntries[`cels/${celRow.celId}.bin`] = new Uint8Array(celRow.data)
    }
    zipEntries['cels/manifest.json'] = strToU8(JSON.stringify(celManifest))
  }

  zipEntries['history/undo.bin'] = encodeHistoryStack(hist.undoStack)
  zipEntries['history/redo.bin'] = encodeHistoryStack(hist.redoStack)

  const manifest: SingleArtworkBundleManifest = {
    format: SINGLE_ARTWORK_BUNDLE_FORMAT,
    version: SINGLE_ARTWORK_BUNDLE_VERSION,
    exportedAt: Date.now(),
    counts: {
      layers: normalizedLayersMeta.length,
      cels: projCels.length,
      undoEntries: hist.undoStack.length,
      redoEntries: hist.redoStack.length,
    },
  }
  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest))

  const bundleBytes = zipSync(zipEntries, { level: 6 })
  const frameCount =
    Array.isArray(proj.frames) && proj.frames.length > 0
      ? proj.frames.length
      : 1

  return {
    bundleBytes,
    projectName: proj.name,
    width: proj.width,
    height: proj.height,
    frameCount,
  }
}

/**
 * Validates and imports a received P2P single-artwork binary bundle into IndexedDB as a BRAND-NEW project
 * (assigning a fresh `proj-...` ID so existing local artworks are NEVER overwritten),
 * faithfully preserving layers, animation cels, palette (`colorTable` + `displayOrder`), and Undo/Redo history!
 */
export async function importSingleProjectBundleBytes(
  bundleBytes: Uint8Array,
  targetDb: DotDotDatabase = db
): Promise<ProjectRecord> {
  if (!bundleBytes || bundleBytes.byteLength < 22) {
    throw new Error('INVALID_BUNDLE: Artwork bundle is empty or corrupted')
  }

  let files: Record<string, Uint8Array>
  try {
    files = unzipSync(bundleBytes)
  } catch {
    throw new Error('INVALID_BUNDLE: Failed to decompress artwork bundle')
  }

  const manifestRaw = files['manifest.json']
  const projectRaw = files['project.json']
  if (!manifestRaw || !projectRaw) {
    throw new Error('INVALID_BUNDLE: Missing manifest or project metadata')
  }

  let manifest: SingleArtworkBundleManifest
  try {
    manifest = JSON.parse(
      strFromU8(manifestRaw)
    ) as SingleArtworkBundleManifest
  } catch {
    throw new Error('INVALID_BUNDLE: Corrupted manifest JSON')
  }
  if (!manifest || manifest.format !== SINGLE_ARTWORK_BUNDLE_FORMAT) {
    throw new Error('UNSUPPORTED_BUNDLE: Unsupported artwork bundle format')
  }
  if (
    typeof manifest.version !== 'number' ||
    manifest.version > SINGLE_ARTWORK_BUNDLE_VERSION
  ) {
    throw new Error(
      `UNSUPPORTED_BUNDLE_VERSION: Future bundle version (${String(manifest.version)})`
    )
  }
  if (manifest.version < 1) {
    throw new Error(
      `UNSUPPORTED_BUNDLE_VERSION: Legacy bundle version (${String(manifest.version)})`
    )
  }

  let parsedProj: Omit<ProjectRecord, 'thumbnailPng'>
  try {
    parsedProj = JSON.parse(strFromU8(projectRaw)) as Omit<
      ProjectRecord,
      'thumbnailPng'
    >
  } catch {
    throw new Error('INVALID_BUNDLE: Corrupted project metadata JSON')
  }
  if (
    !parsedProj ||
    typeof parsedProj.name !== 'string' ||
    typeof parsedProj.width !== 'number' ||
    typeof parsedProj.height !== 'number' ||
    !Number.isInteger(parsedProj.width) ||
    !Number.isInteger(parsedProj.height) ||
    parsedProj.width < 1 ||
    parsedProj.width > MAX_CANVAS_SIZE ||
    parsedProj.height < 1 ||
    parsedProj.height > MAX_CANVAS_SIZE ||
    !Array.isArray(parsedProj.layers) ||
    parsedProj.layers.length < 1 ||
    countRasterLayers(parsedProj.layers) > MAX_LAYERS
  ) {
    throw new Error('INVALID_BUNDLE: Invalid project dimensions or layers')
  }

  const VALID_BLENDS = new Set([
    'normal',
    'multiply',
    'screen',
    'overlay',
    'darken',
    'lighten',
    'add',
    'difference',
  ])
  const seenLayerIds = new Set<string>()
  for (const lm of parsedProj.layers) {
    if (!lm || typeof lm.id !== 'string' || !lm.id.trim()) {
      throw new Error('INVALID_BUNDLE: Layer missing valid ID')
    }
    if (seenLayerIds.has(lm.id)) {
      throw new Error(`INVALID_BUNDLE: Duplicate layer ID ${lm.id}`)
    }
    seenLayerIds.add(lm.id)
  }
  if (!parsedProj.layers.some((l) => !isGroupLayer(l))) {
    throw new Error('INVALID_BUNDLE: Project must contain at least 1 raster layer')
  }

  // Assign a fresh unique Project ID so receiving the same artwork multiple times never overwrites local work!
  const newProjectId = generateId('proj')
  const now = Date.now()

  const normalizedPalette = normalizeProjectPalette(parsedProj.palette)
  const layerPixels: LayerPixelRecord[] = []
  const runtimeLayersForThumb: LayerRuntime[] = []
  const normalizedMetaList: LayerMeta[] = []

  for (const layerMeta of parsedProj.layers) {
    const bin = files[`layers/${layerMeta.id}.bin`]
    if (!bin) {
      throw new Error(`MISSING_LAYER_BIN: Missing layer ${layerMeta.id}`)
    }
    const geo = normalizeLayerGeometry(
      {
        offsetX: layerMeta.offsetX,
        offsetY: layerMeta.offsetY,
        dataWidth: layerMeta.dataWidth,
        dataHeight: layerMeta.dataHeight,
        data: new Uint8Array(0),
      },
      parsedProj.width,
      parsedProj.height
    )
    const expectedBytes = geo.dataWidth * geo.dataHeight
    if (bin.byteLength !== expectedBytes) {
      throw new Error('CORRUPT_LAYER_BIN: Layer byte length mismatch')
    }

    const copy = new Uint8Array(bin)
    layerPixels.push({
      key: `${newProjectId}:${layerMeta.id}`,
      projectId: newProjectId,
      layerId: layerMeta.id,
      data: copy,
      format: 'indexed-v1',
      offsetX: geo.offsetX,
      offsetY: geo.offsetY,
      dataWidth: geo.dataWidth,
      dataHeight: geo.dataHeight,
    })

    const normalizedMeta: LayerMeta = {
      ...layerMeta,
      name:
        typeof layerMeta.name === 'string' && layerMeta.name.trim()
          ? layerMeta.name.trim()
          : 'Layer',
      kind: isGroupLayer(layerMeta) ? 'group' : 'layer',
      parentId: layerMeta.parentId ?? null,
      collapsed: isGroupLayer(layerMeta) ? Boolean(layerMeta.collapsed) : undefined,
      visible: layerMeta.visible !== false,
      locked: Boolean(layerMeta.locked),
      opacity:
        typeof layerMeta.opacity === 'number' && Number.isFinite(layerMeta.opacity)
          ? Math.max(0, Math.min(100, Math.round(layerMeta.opacity)))
          : 100,
      blendMode: VALID_BLENDS.has(layerMeta.blendMode)
        ? layerMeta.blendMode
        : 'normal',
      clipping: isGroupLayer(layerMeta) ? false : Boolean(layerMeta.clipping),
      offsetX: geo.offsetX,
      offsetY: geo.offsetY,
      dataWidth: geo.dataWidth,
      dataHeight: geo.dataHeight,
    }
    normalizedMetaList.push(normalizedMeta)
    runtimeLayersForThumb.push({
      ...normalizedMeta,
      offsetX: geo.offsetX,
      offsetY: geo.offsetY,
      dataWidth: geo.dataWidth,
      dataHeight: geo.dataHeight,
      data: new Uint8Array(copy),
    })
  }

  const celBuffers: CelBufferRecord[] = []
  const runtimeCelBuffers: Record<string, CelBufferRuntime> = {}
  const celManifestRaw = files['cels/manifest.json']
  if (celManifestRaw) {
    let celMetaList: EncodedCelGeometryMeta[]
    try {
      celMetaList = JSON.parse(
        strFromU8(celManifestRaw)
      ) as EncodedCelGeometryMeta[]
    } catch {
      throw new Error('INVALID_CEL_MANIFEST: Corrupted cel manifest JSON')
    }
    if (!Array.isArray(celMetaList)) {
      throw new Error('INVALID_CEL_MANIFEST')
    }
    for (const celMeta of celMetaList) {
      const celBin = files[`cels/${celMeta.celId}.bin`]
      if (!celBin) {
        throw new Error(`MISSING_CEL_BIN: ${celMeta.celId}`)
      }
      const geo = normalizeLayerGeometry(
        {
          offsetX: celMeta.offsetX,
          offsetY: celMeta.offsetY,
          dataWidth: celMeta.dataWidth,
          dataHeight: celMeta.dataHeight,
          data: new Uint8Array(0),
        },
        parsedProj.width,
        parsedProj.height
      )
      if (celBin.byteLength !== geo.dataWidth * geo.dataHeight) {
        throw new Error('CORRUPT_CEL_BIN: Cel byte length mismatch')
      }
      const copy = new Uint8Array(celBin)
      celBuffers.push({
        key: `${newProjectId}:${celMeta.celId}`,
        projectId: newProjectId,
        celId: celMeta.celId,
        offsetX: geo.offsetX,
        offsetY: geo.offsetY,
        dataWidth: geo.dataWidth,
        dataHeight: geo.dataHeight,
        data: copy,
        format: 'indexed-v1',
      })
      runtimeCelBuffers[celMeta.celId] = {
        id: celMeta.celId,
        offsetX: geo.offsetX,
        offsetY: geo.offsetY,
        dataWidth: geo.dataWidth,
        dataHeight: geo.dataHeight,
        data: new Uint8Array(copy),
      }
    }
  }

  const undoBin = files['history/undo.bin']
  const redoBin = files['history/redo.bin']
  let undoStack: ProjectHistoryRecord['undoStack'] = []
  let redoStack: ProjectHistoryRecord['redoStack'] = []
  try {
    undoStack = undoBin ? decodeHistoryStack(undoBin, 1) : []
    redoStack = redoBin ? decodeHistoryStack(redoBin, 1) : []
  } catch {
    throw new Error('CORRUPT_HISTORY_BIN: Corrupted Undo/Redo history data')
  }

  const sanitizedMetaTree = normalizeLayerTreeOrder(normalizedMetaList)
  const sanitizedFrames =
    Array.isArray(parsedProj.frames) && parsedProj.frames.length >= 1
      ? parsedProj.frames.map((f, idx) => ({
          id:
            typeof f?.id === 'string' && f.id.trim()
              ? f.id.trim()
              : `frame-${idx + 1}`,
          durationMs:
            typeof f?.durationMs === 'number' && Number.isFinite(f.durationMs)
              ? Math.max(10, Math.min(60000, Math.round(f.durationMs)))
              : DEFAULT_FRAME_DURATION_MS,
        }))
      : [{ id: 'frame-1', durationMs: DEFAULT_FRAME_DURATION_MS }]

  const sanitizedCels: Record<string, { kind: 'cel'; celId: string } | { kind: 'empty' }> = {}
  if (parsedProj.cels && typeof parsedProj.cels === 'object') {
    for (const [k, v] of Object.entries(parsedProj.cels)) {
      if (v && v.kind === 'cel') {
        if (typeof v.celId !== 'string' || !runtimeCelBuffers[v.celId]) {
          throw new Error(`MISSING_CEL_BIN: Missing cel buffer ${String(v.celId)}`)
        }
        sanitizedCels[k] = { kind: 'cel', celId: v.celId }
      } else {
        sanitizedCels[k] = { kind: 'empty' }
      }
    }
  }

  const sanitizedTags = normalizeAnimationTags(
    parsedProj.tags,
    sanitizedFrames.length
  )
  const validActiveLayerId =
    sanitizedMetaTree.some(
      (l) => l.id === parsedProj.activeLayerId && !isGroupLayer(l)
    )
      ? parsedProj.activeLayerId
      : (
          sanitizedMetaTree.find((l) => !isGroupLayer(l)) ?? sanitizedMetaTree[0]!
        ).id
  const validActiveFrameId = sanitizedFrames.some(
    (f) => f.id === parsedProj.activeFrameId
  )
    ? parsedProj.activeFrameId!
    : sanitizedFrames[0]!.id
  const validActiveTagId =
    parsedProj.activeTagId &&
    sanitizedTags.some((tg) => tg.id === parsedProj.activeTagId)
      ? parsedProj.activeTagId
      : null
  const validSelectedColorIndex =
    parsedProj.selectedColorIndex === -1
      ? -1
      : typeof parsedProj.selectedColorIndex === 'number' &&
          Number.isFinite(parsedProj.selectedColorIndex)
        ? Math.max(
            0,
            Math.min(
              normalizedPalette.colors.length - 1,
              Math.trunc(parsedProj.selectedColorIndex)
            )
          )
        : 0

  const thumbLayers =
    Object.keys(runtimeCelBuffers).length > 0 &&
    Object.keys(sanitizedCels).length > 0
      ? projectFrameLayers(
          sanitizedMetaTree,
          sanitizedCels,
          runtimeCelBuffers,
          sanitizedFrames[0]!.id,
          parsedProj.width,
          parsedProj.height
        )
      : normalizeLayerTreeOrder(runtimeLayersForThumb)

  const { png: thumbnailPng } = exportCompositePngBytes(
    thumbLayers,
    parsedProj.width,
    parsedProj.height,
    1,
    { palette: normalizedPalette }
  )

  const existingProjects = await targetDb.projects.toArray()
  const minOrder = existingProjects.reduce(
    (min, p) => Math.min(min, p.order ?? 0),
    0
  )

  const newProject: ProjectRecord = {
    ...parsedProj,
    id: newProjectId,
    name: parsedProj.name.trim() || 'Shared Artwork',
    pixelFormat: 'indexed-v1',
    palette: normalizedPalette,
    selectedColorIndex: validSelectedColorIndex,
    layers: sanitizedMetaTree,
    activeLayerId: validActiveLayerId,
    frames: sanitizedFrames,
    cels: sanitizedCels,
    activeFrameId: validActiveFrameId,
    tags: sanitizedTags,
    showAnimationTags: Boolean(parsedProj.showAnimationTags),
    activeTagId: validActiveTagId,
    thumbnailPng,
    order: minOrder - 1,
    createdAt: parsedProj.createdAt || now,
    updatedAt: now,
  }

  const historyRecord: ProjectHistoryRecord = {
    projectId: newProjectId,
    undoStack,
    redoStack,
    updatedAt: now,
  }

  await targetDb.transaction(
    'rw',
    [
      targetDb.projects,
      targetDb.layerPixels,
      targetDb.celBuffers,
      targetDb.histories,
      targetDb.migrationStates,
    ],
    async () => {
      await targetDb.projects.put(newProject)
      if (layerPixels.length > 0) {
        await targetDb.layerPixels.bulkPut(layerPixels)
      }
      if (celBuffers.length > 0) {
        await targetDb.celBuffers.bulkPut(celBuffers)
      }
      await targetDb.histories.put(historyRecord)
      await targetDb.migrationStates.put({
        projectId: newProjectId,
        stage: 'completed',
        updatedAt: now,
      })
    }
  )

  return newProject
}

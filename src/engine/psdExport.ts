import type { BlendMode, LayerRuntime, ProjectPalette } from '../types'
import { TRANSPARENT_INDEX } from '../types'
import { compositeLayers } from './compositor'
import { buildPaletteRgbaLut, normalizeProjectPalette } from './indexedPalette'
import { isGroupLayer, normalizeLayerTreeOrder } from './layerGroup'

const DOTDOT_TO_PSD_BLEND: Record<BlendMode, string> = {
  normal: 'norm',
  multiply: 'mul ',
  screen: 'scrn',
  overlay: 'over',
  darken: 'dark',
  lighten: 'lite',
  add: 'lddg', // Linear Dodge (Add)
  difference: 'diff',
}

class BeWriter {
  public buf: Uint8Array
  private view: DataView
  public length = 0

  constructor(initialCapacity = 8192) {
    this.buf = new Uint8Array(initialCapacity)
    this.view = new DataView(this.buf.buffer)
  }

  private reserve(extra: number): void {
    if (this.length + extra <= this.buf.length) return
    let nextCap = this.buf.length * 2
    while (nextCap < this.length + extra) nextCap *= 2
    const grown = new Uint8Array(nextCap)
    grown.set(this.buf.subarray(0, this.length))
    this.buf = grown
    this.view = new DataView(this.buf.buffer)
  }

  u8(v: number): void {
    this.reserve(1)
    this.view.setUint8(this.length++, v & 0xff)
  }

  u16(v: number): void {
    this.reserve(2)
    this.view.setUint16(this.length, v & 0xffff, false)
    this.length += 2
  }

  i16(v: number): void {
    this.reserve(2)
    this.view.setInt16(this.length, v, false)
    this.length += 2
  }

  u32(v: number): void {
    this.reserve(4)
    this.view.setUint32(this.length, v >>> 0, false)
    this.length += 4
  }

  i32(v: number): void {
    this.reserve(4)
    this.view.setInt32(this.length, v | 0, false)
    this.length += 4
  }

  ascii4(tag: string): void {
    this.reserve(4)
    for (let i = 0; i < 4; i++) {
      this.buf[this.length++] = tag.charCodeAt(i) & 0xff
    }
  }

  zeros(count: number): void {
    if (count <= 0) return
    this.reserve(count)
    this.buf.fill(0, this.length, this.length + count)
    this.length += count
  }

  bytes(arr: Uint8Array): void {
    if (arr.length === 0) return
    this.reserve(arr.length)
    this.buf.set(arr, this.length)
    this.length += arr.length
  }

  patchU32(offset: number, v: number): void {
    this.view.setUint32(offset, v >>> 0, false)
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.length)
  }
}

interface PsdEmittedRecord {
  name: string
  top: number
  left: number
  bottom: number
  right: number
  blendKey: string
  opacity255: number
  clipping: boolean
  visible: boolean
  locked: boolean
  sectionDividerType?: 1 | 2 | 3 // 1=open folder, 2=closed folder, 3=bounding section divider (`</Layer group>`)
  groupDepth?: number // 0-based nesting depth (`0..4` -> standard `'lsct'`, `>= 5` -> nested `'lsdk'`)
  channels: [Uint8Array, Uint8Array, Uint8Array, Uint8Array] // A (-1), R (0), G (1), B (2) raw uncompressed planar bytes
}

function writePascalAsciiName(w: BeWriter, name: string, padMultiple = 4): void {
  const safeAscii = Array.from(name || 'Layer')
    .map((ch) => {
      const code = ch.charCodeAt(0)
      return code >= 0x20 && code <= 0x7e ? code : 0x5f // '_'
    })
    .slice(0, 255)
  const totalUnpadded = 1 + safeAscii.length
  const pad = (padMultiple - (totalUnpadded % padMultiple)) % padMultiple
  w.u8(safeAscii.length)
  for (const b of safeAscii) w.u8(b)
  w.zeros(pad)
}

function writeLuniUnicodeBlock(w: BeWriter, name: string): void {
  const text = name || 'Layer'
  w.ascii4('8BIM')
  w.ascii4('luni')
  const lenPos = w.length
  w.u32(0)
  const start = w.length
  w.u32(text.length)
  for (let i = 0; i < text.length; i++) {
    w.u16(text.charCodeAt(i))
  }
  const pad4 = (4 - ((w.length - start) % 4)) % 4
  w.zeros(pad4)
  w.patchU32(lenPos, w.length - start)
}

/**
 * Write Adobe Photoshop Section Divider Setting (`lsct` for group depth `0..4`, `lsdk` for deep nested depth `>= 5` per Photoshop CS5+ spec).
 * - `dividerType === 3` (`</Layer group>` bounding end): canonical 4-byte payload (`u32(3)`).
 * - `dividerType === 1 | 2` (open / closed folder header): 12-byte payload (`u32(type)` + `'8BIM'` + `blendKey`).
 */
function writeSectionDividerBlock(
  w: BeWriter,
  dividerType: 1 | 2 | 3,
  blendKey: string,
  groupDepth = 0
): void {
  const key = groupDepth >= 5 ? 'lsdk' : 'lsct'
  w.ascii4('8BIM')
  w.ascii4(key)
  if (dividerType === 3) {
    w.u32(4)
    w.u32(3)
  } else {
    w.u32(12)
    w.u32(dividerType)
    w.ascii4('8BIM')
    w.ascii4(blendKey)
  }
}

function extractRasterPlanarChannels(
  layer: LayerRuntime,
  canvasWidth: number,
  canvasHeight: number,
  rgbaTable: Uint8ClampedArray | Uint8Array
): {
  top: number
  left: number
  bottom: number
  right: number
  channels: [Uint8Array, Uint8Array, Uint8Array, Uint8Array]
} {
  const dw = layer.dataWidth
  const dh = layer.dataHeight
  const ox = layer.offsetX
  const oy = layer.offsetY

  // Clamp bounds to intersect or keep full layer rect if non-empty
  let minX = dw
  let minY = dh
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < dh; y++) {
    const rowOff = y * dw
    for (let x = 0; x < dw; x++) {
      const idx = layer.data[rowOff + x]!
      if (idx !== TRANSPARENT_INDEX && rgbaTable[idx * 4 + 3]! > 0) {
        if (x < minX) minX = x
        if (y < minY) minY = y
        if (x > maxX) maxX = x
        if (y > maxY) maxY = y
      }
    }
  }

  void canvasWidth
  void canvasHeight

  if (maxX < minX || maxY < minY) {
    const empty = new Uint8Array(0)
    return {
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      channels: [empty, empty, empty, empty],
    }
  }

  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const count = w * h
  const chA = new Uint8Array(count)
  const chR = new Uint8Array(count)
  const chG = new Uint8Array(count)
  const chB = new Uint8Array(count)

  let p = 0
  for (let y = minY; y <= maxY; y++) {
    const rowOff = y * dw
    for (let x = minX; x <= maxX; x++) {
      const fixedIdx = layer.data[rowOff + x]!
      if (fixedIdx !== TRANSPARENT_INDEX) {
        const tOff = fixedIdx * 4
        const a = rgbaTable[tOff + 3]!
        if (a > 0) {
          chR[p] = rgbaTable[tOff]!
          chG[p] = rgbaTable[tOff + 1]!
          chB[p] = rgbaTable[tOff + 2]!
          chA[p] = a
        }
      }
      p++
    }
  }

  return {
    top: oy + minY,
    left: ox + minX,
    bottom: oy + maxY + 1,
    right: ox + maxX + 1,
    channels: [chA, chR, chG, chB],
  }
}

/**
 * Pure-TS Adobe Photoshop `.psd` v1 (`8BPS`) 8-bit RGBA encoder!
 * - Preserves individual Raster Layers (UTF-16 `luni` layer names, blend modes, opacity, visibility, lock, clipping masks, exact pixel bounds)
 * - Preserves hierarchical Layer Groups via Photoshop `lsdk` section divider records (`type 3` bounding end + `type 1/2` open/closed folder header)
 * - Embeds flattened composite RGBA preview in the Image Data section so macOS QuickLook, Windows Explorer, Clip Studio Paint, Procreate, Krita, Aseprite, and Photoshop render thumbnails & layers cleanly!
 */
export function encodeLayersToPsdBytes(options: {
  width: number
  height: number
  layers: readonly LayerRuntime[]
  palette: ProjectPalette
  scale?: number
}): Uint8Array {
  const scale = Math.max(1, Math.min(8, Math.trunc(options.scale ?? 1)))
  const outW = options.width * scale
  const outH = options.height * scale
  const normPal = normalizeProjectPalette(options.palette)
  const rgbaTable = buildPaletteRgbaLut(normPal)

  // Ensure at least 1 raster layer record exists even if `options.layers` was empty
  const inputLayers: readonly LayerRuntime[] =
    options.layers.length > 0
      ? options.layers
      : [
          {
            id: 'layer-empty',
            name: 'Layer 1',
            kind: 'layer',
            parentId: null,
            visible: true,
            locked: false,
            opacity: 100,
            blendMode: 'normal',
            clipping: false,
            offsetX: 0,
            offsetY: 0,
            dataWidth: options.width,
            dataHeight: options.height,
            data: new Uint8Array(options.width * options.height).fill(
              TRANSPARENT_INDEX
            ),
          },
        ]

  // Scale raster layers if `scale > 1` so PSD canvas & layers match requested export scale
  const scaledLayers: LayerRuntime[] = normalizeLayerTreeOrder(inputLayers).map(
    (l) => {
      if (isGroupLayer(l) || scale === 1) return l
      const sw = l.dataWidth * scale
      const sh = l.dataHeight * scale
      const scaledData = new Uint8Array(sw * sh)
      scaledData.fill(TRANSPARENT_INDEX)
      for (let y = 0; y < l.dataHeight; y++) {
        for (let x = 0; x < l.dataWidth; x++) {
          const val = l.data[y * l.dataWidth + x]!
          if (val === TRANSPARENT_INDEX) continue
          const baseY = y * scale
          const baseX = x * scale
          for (let dy = 0; dy < scale; dy++) {
            const row = (baseY + dy) * sw + baseX
            for (let dx = 0; dx < scale; dx++) {
              scaledData[row + dx] = val
            }
          }
        }
      }
      return {
        ...l,
        offsetX: l.offsetX * scale,
        offsetY: l.offsetY * scale,
        dataWidth: sw,
        dataHeight: sh,
        data: scaledData,
      }
    }
  )

  // Group children by `parentId` in bottom-to-top order
  const childrenByParent = new Map<string | null, LayerRuntime[]>()
  for (const item of scaledLayers) {
    const key = item.parentId ?? null
    const list = childrenByParent.get(key) ?? []
    list.push(item)
    childrenByParent.set(key, list)
  }

  const psdRecords: PsdEmittedRecord[] = []
  const emptyPlane = new Uint8Array(0)

  const emitPsdSubtreeBottomToTop = (node: LayerRuntime, depth: number) => {
    const blendKey = DOTDOT_TO_PSD_BLEND[node.blendMode] ?? 'norm'
    const opacity255 = Math.max(
      0,
      Math.min(255, Math.round((node.opacity / 100) * 255))
    )
    if (isGroupLayer(node)) {
      // 1. Bottom bounding section divider (`</Layer group>`, `lsct`/`lsdk` type 3)
      psdRecords.push({
        name: '</Layer group>',
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        blendKey: 'norm',
        opacity255: 255,
        clipping: false,
        visible: true,
        locked: false,
        sectionDividerType: 3,
        groupDepth: depth,
        channels: [emptyPlane, emptyPlane, emptyPlane, emptyPlane],
      })
      // 2. Group children in bottom-to-top order
      for (const child of childrenByParent.get(node.id) ?? []) {
        emitPsdSubtreeBottomToTop(child, depth + 1)
      }
      // 3. Top group folder header (`lsct`/`lsdk` type 1 = open, type 2 = closed)
      psdRecords.push({
        name: node.name || 'Group',
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        blendKey,
        opacity255,
        clipping: false,
        visible: node.visible,
        locked: Boolean(node.locked),
        sectionDividerType: node.collapsed ? 2 : 1,
        groupDepth: depth,
        channels: [emptyPlane, emptyPlane, emptyPlane, emptyPlane],
      })
    } else {
      const extracted = extractRasterPlanarChannels(
        node,
        outW,
        outH,
        rgbaTable
      )
      psdRecords.push({
        name: node.name || 'Layer',
        top: extracted.top,
        left: extracted.left,
        bottom: extracted.bottom,
        right: extracted.right,
        blendKey,
        opacity255,
        clipping: Boolean(node.clipping),
        visible: node.visible,
        locked: Boolean(node.locked),
        channels: extracted.channels,
      })
    }
  }

  for (const root of childrenByParent.get(null) ?? []) {
    emitPsdSubtreeBottomToTop(root, 0)
  }

  const w = new BeWriter(Math.max(16384, outW * outH * 6))

  // ==================== 1. FILE HEADER (26 bytes) ====================
  w.ascii4('8BPS')
  w.u16(1) // Version 1 PSD
  w.zeros(6) // Reserved
  w.u16(4) // 4 channels in composite image (R, G, B, A)
  w.u32(outH)
  w.u32(outW)
  w.u16(8) // 8 bits per channel
  w.u16(3) // RGB color mode (3)

  // ==================== 2. COLOR MODE DATA (4 bytes) ====================
  w.u32(0)

  // ==================== 3. IMAGE RESOURCES (4 bytes) ====================
  w.u32(0)

  // ==================== 4. LAYER AND MASK INFORMATION ====================
  const layerAndMaskLenPos = w.length
  w.u32(0)
  const layerAndMaskStart = w.length

  const layerInfoLenPos = w.length
  w.u32(0)
  const layerInfoStart = w.length

  // Negative layer count indicates 1st alpha channel contains transparency for merged result
  w.i16(-psdRecords.length)

  // 4a. Layer Records Directory
  const channelIds = [-1, 0, 1, 2] as const // A, R, G, B
  for (const rec of psdRecords) {
    w.i32(rec.top)
    w.i32(rec.left)
    w.i32(rec.bottom)
    w.i32(rec.right)
    w.u16(4) // 4 channels: A (-1), R (0), G (1), B (2)
    for (let c = 0; c < 4; c++) {
      w.i16(channelIds[c]!)
      // 2 bytes compression method (`0` = Raw Uncompressed) + planar channel bytes
      w.u32(2 + rec.channels[c]!.length)
    }
    w.ascii4('8BIM')
    w.ascii4(rec.blendKey)
    w.u8(rec.opacity255)
    w.u8(rec.clipping ? 1 : 0)

    // Flags: bit 0 = transparency protected, bit 1 = invisible (`1` means hidden!), bit 3+4 = pixel data irrelevant for group divider
    let flags = 0
    if (rec.locked) flags |= 1
    if (!rec.visible) flags |= 2
    if (rec.sectionDividerType !== undefined) {
      flags |= 8 | 16
    }
    w.u8(flags)
    w.u8(0) // Filler

    const extraLenPos = w.length
    w.u32(0)
    const extraStart = w.length

    w.u32(0) // Layer mask data length = 0
    w.u32(0) // Layer blending ranges length = 0
    writePascalAsciiName(w, rec.name, 4)
    writeLuniUnicodeBlock(w, rec.name)
    if (rec.sectionDividerType !== undefined) {
      writeSectionDividerBlock(
        w,
        rec.sectionDividerType,
        rec.blendKey,
        rec.groupDepth ?? 0
      )
    }

    // Pad extra data to even length
    if ((w.length - extraStart) % 2 !== 0) {
      w.u8(0)
    }
    w.patchU32(extraLenPos, w.length - extraStart)
  }

  // 4b. Channel Image Data for each Layer Record
  for (const rec of psdRecords) {
    for (let c = 0; c < 4; c++) {
      w.u16(0) // Compression = 0 (Raw uncompressed planar data)
      w.bytes(rec.channels[c]!)
    }
  }

  // Pad Layer Info section to a multiple of 2 bytes (PSD spec requirement)
  if ((w.length - layerInfoStart) % 2 !== 0) {
    w.u8(0)
  }
  w.patchU32(layerInfoLenPos, w.length - layerInfoStart)

  // Global Layer Mask Info (empty = 0 bytes)
  w.u32(0)

  w.patchU32(layerAndMaskLenPos, w.length - layerAndMaskStart)

  // ==================== 5. COMPOSITE MERGED IMAGE DATA ====================
  const compositeRgba = compositeLayers(scaledLayers, outW, outH, {
    palette: normPal,
  })
  const pxCount = outW * outH
  const compR = new Uint8Array(pxCount)
  const compG = new Uint8Array(pxCount)
  const compB = new Uint8Array(pxCount)
  const compA = new Uint8Array(pxCount)
  for (let i = 0; i < pxCount; i++) {
    const off = i * 4
    compR[i] = compositeRgba[off]!
    compG[i] = compositeRgba[off + 1]!
    compB[i] = compositeRgba[off + 2]!
    compA[i] = compositeRgba[off + 3]!
  }

  w.u16(0) // Compression = 0 (Raw planar R, G, B, A)
  w.bytes(compR)
  w.bytes(compG)
  w.bytes(compB)
  w.bytes(compA)

  return w.toUint8Array()
}

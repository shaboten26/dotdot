import { zlibSync } from 'fflate'
import { DOTDOT_PNG_META_KEYWORD, upscaleNearestNeighbor } from './compositor'

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
])

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function computeCrc32(typeBytes: Uint8Array, data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < typeBytes.length; i++) {
    c = CRC32_TABLE[(c ^ typeBytes[i]!) & 0xff]! ^ (c >>> 8)
  }
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

export function makePngChunk(typeAscii: string, payload: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4)
  for (let i = 0; i < 4; i++) {
    typeBytes[i] = typeAscii.charCodeAt(i) & 0xff
  }
  const out = new Uint8Array(12 + payload.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, payload.length, false)
  out.set(typeBytes, 4)
  out.set(payload, 8)
  view.setUint32(8 + payload.length, computeCrc32(typeBytes, payload), false)
  return out
}

function compressRgbaScanlines(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const rowBytes = width * 4
  const filtered = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    const dstOff = y * (rowBytes + 1)
    filtered[dstOff] = 0 // Filter 0 (None) — crisp & fast for pixel art
    const srcOff = y * rowBytes
    filtered.set(rgba.subarray(srcOff, srcOff + rowBytes), dstOff + 1)
  }
  return zlibSync(filtered, { level: 6 })
}

function buildFctlPayload(params: {
  sequenceNumber: number
  width: number
  height: number
  xOffset: number
  yOffset: number
  delayMs: number
  disposeOp: 0 | 1 | 2
  blendOp: 0 | 1
}): Uint8Array {
  const payload = new Uint8Array(26)
  const view = new DataView(payload.buffer)
  const safeMs = Math.max(10, Math.min(60000, Math.round(params.delayMs || 100)))
  view.setUint32(0, params.sequenceNumber >>> 0, false)
  view.setUint32(4, params.width >>> 0, false)
  view.setUint32(8, params.height >>> 0, false)
  view.setUint32(12, params.xOffset >>> 0, false)
  view.setUint32(16, params.yOffset >>> 0, false)
  view.setUint16(20, safeMs, false) // delay_num in ms
  view.setUint16(22, 1000, false) // delay_den = 1000 (exact millisecond precision!)
  payload[24] = params.disposeOp // APNG_DISPOSE_OP_BACKGROUND = 1 clears frame box to transparent before next frame!
  payload[25] = params.blendOp // APNG_BLEND_OP_SOURCE = 0 replaces full RGBA cleanly!
  return payload
}

/**
 * Pure-TS lossless 32-bit RGBA Animated PNG (`APNG`, `.png`) encoder!
 * - Zero color quantization (full 8-bit RGBA transparency + up to 16.7M colors)
 * - Exact millisecond frame delays (`delay_den = 1000`)
 * - Backward-compatible with static PNG viewers (frame 0 is stored in standard `IDAT`)
 */
export function encodeFramesToApngBytes(options: {
  frames1x: ReadonlyArray<{ rgba: Uint8ClampedArray | Uint8Array; durationMs: number }>
  width1x: number
  height1x: number
  scale?: number
  loop?: boolean
  embedMetadata?: boolean
}): {
  bytes: Uint8Array
  outWidth: number
  outHeight: number
} {
  const scale = Math.max(1, Math.trunc(options.scale ?? 1))
  const outWidth = options.width1x * scale
  const outHeight = options.height1x * scale
  const sourceFrames =
    options.frames1x.length > 0
      ? options.frames1x
      : [
          {
            rgba: new Uint8ClampedArray(options.width1x * options.height1x * 4),
            durationMs: 100,
          },
        ]

  const chunks: Uint8Array[] = [PNG_SIGNATURE]

  // 1. IHDR (13 bytes)
  const ihdr = new Uint8Array(13)
  const ihdrView = new DataView(ihdr.buffer)
  ihdrView.setUint32(0, outWidth, false)
  ihdrView.setUint32(4, outHeight, false)
  ihdr[8] = 8 // 8-bit depth
  ihdr[9] = 6 // Color type 6 = Truecolor with Alpha (RGBA)
  ihdr[10] = 0 // Deflate compression
  ihdr[11] = 0 // Adaptive filtering
  ihdr[12] = 0 // Non-interlaced
  chunks.push(makePngChunk('IHDR', ihdr))
  if (options.embedMetadata !== false) {
    const metadata = { app: 'dotdot', version: 1, originalWidth: options.width1x,
      originalHeight: options.height1x, scale, exportedWidth: outWidth, exportedHeight: outHeight }
    chunks.push(makePngChunk('tEXt', new TextEncoder().encode(`${DOTDOT_PNG_META_KEYWORD}\0${JSON.stringify(metadata)}`)))
  }


  // 2. acTL (8 bytes: num_frames, num_plays — 0 means infinite loop, 1 means play once)
  const actl = new Uint8Array(8)
  const actlView = new DataView(actl.buffer)
  actlView.setUint32(0, sourceFrames.length, false)
  actlView.setUint32(4, options.loop === false ? 1 : 0, false)
  chunks.push(makePngChunk('acTL', actl))

  let seq = 0
  for (let i = 0; i < sourceFrames.length; i++) {
    const f = sourceFrames[i]!
    const upscaled =
      scale === 1
        ? {
            data: f.rgba,
            width: outWidth,
            height: outHeight,
          }
        : upscaleNearestNeighbor(
            new Uint8ClampedArray(f.rgba),
            options.width1x,
            options.height1x,
            scale
          )

    // fcTL before frame data
    const fctl = buildFctlPayload({
      sequenceNumber: seq++,
      width: outWidth,
      height: outHeight,
      xOffset: 0,
      yOffset: 0,
      delayMs: f.durationMs,
      disposeOp: 1, // APNG_DISPOSE_OP_BACKGROUND
      blendOp: 0, // APNG_BLEND_OP_SOURCE
    })
    chunks.push(makePngChunk('fcTL', fctl))

    const compressed = compressRgbaScanlines(upscaled.data, outWidth, outHeight)
    if (i === 0) {
      chunks.push(makePngChunk('IDAT', compressed))
    } else {
      const fdat = new Uint8Array(4 + compressed.length)
      new DataView(fdat.buffer).setUint32(0, seq++, false)
      fdat.set(compressed, 4)
      chunks.push(makePngChunk('fdAT', fdat))
    }
  }

  // 3. IEND
  chunks.push(makePngChunk('IEND', new Uint8Array(0)))

  const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(totalBytes)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.length
  }

  return {
    bytes: out,
    outWidth,
    outHeight,
  }
}

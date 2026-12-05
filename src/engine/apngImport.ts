import { clampFrameDurationMs } from './animation'
import { makePngChunk } from './apngEncoder'
import { DOTDOT_PNG_META_KEYWORD } from './compositor'
import {
  GIF_HARD_MAX_DIMENSION,
  GIF_HARD_MAX_FRAMES,
  GIF_HARD_MAX_TOTAL_PIXELS,
  type DecodedRasterAnimation,
  type DecodeGifOptions,
} from './gifImport'
import { decodePngLossless, PNG_SIG } from './pngImport'

function corrupt(reason: string): never {
  throw new Error(`CORRUPT_APNG: ${reason}`)
}

function* pngChunks(bytes: Uint8Array) {
  if (!PNG_SIG.every((byte, index) => bytes[index] === byte)) corrupt('Invalid PNG signature')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset)
    const end = offset + 12 + length
    if (end > bytes.length) corrupt('Truncated chunk')
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8))
    yield { type, data: bytes.subarray(offset + 8, end - 4) }
    if (type === 'IEND') return
    offset = end
  }
  corrupt('Missing IEND')
}

/** APNG commonly uses a .png extension; recognize it by its animation control chunk. */
export function isApng(bytes: Uint8Array): boolean {
  try {
    for (const { type } of pngChunks(bytes)) {
      if (type === 'acTL') return true
      if (type === 'IDAT' || type === 'IEND') break
    }
  } catch { /* Let the selected decoder report invalid image data. */ }
  return false
}

interface FrameControl {
  width: number
  height: number
  x: number
  y: number
  durationMs: number
  dispose: number
  blend: number
  usesIdat: boolean
  parts: Uint8Array[]
}

/** Decode APNG rectangles as PNGs, then build the displayed frame before each disposal. */
export async function decodeApngAnimation(bytes: Uint8Array, options?: DecodeGifOptions): Promise<DecodedRasterAnimation> {
  const frames: DecodedRasterAnimation['frames'] = []
  let header: Uint8Array | undefined
  let width = 0, height = 0, frameCount = 0, plays = 0, sequence = 0
  let canvas: Uint8ClampedArray | undefined
  let current: FrameControl | undefined
  let sawIdat = false
  let rawDotDotMetadata: string | null = null
  const sharedChunks: Uint8Array[] = []

  async function finishFrame() {
    if (!current || !header || !canvas) return
    const { x, y, width: fw, height: fh, dispose, blend, durationMs, parts } = current
    if (!parts.length || frames.length >= frameCount) corrupt('Missing frame data or unexpected frame count')
    options?.signal?.throwIfAborted()
    const ihdr = header.slice()
    const view = new DataView(ihdr.buffer)
    view.setUint32(0, fw)
    view.setUint32(4, fh)
    const chunks = [makePngChunk('IHDR', ihdr), ...sharedChunks,
      ...parts.map((part) => makePngChunk('IDAT', part)), makePngChunk('IEND', new Uint8Array())]
    const png = new Uint8Array(8 + chunks.reduce((n, chunk) => n + chunk.length, 0))
    png.set(PNG_SIG)
    let offset = 8
    for (const chunk of chunks) {
      png.set(chunk, offset)
      offset += chunk.length
    }
    const pixels = decodePngLossless(png, { boundInflate: true }).data
    const before = dispose === 2 && frames.length > 0 ? canvas.slice() : null
    for (let row = 0; row < fh; row++) {
      for (let col = 0; col < fw; col++) {
        const src = (row * fw + col) * 4
        const dst = ((y + row) * width + x + col) * 4
        const sa = pixels[src + 3]!
        if (blend === 0 || sa === 255) {
          for (let c = 0; c < 4; c++) canvas[dst + c] = pixels[src + c]!
        } else if (sa !== 0) {
          const background = (1 - sa / 255) * canvas[dst + 3]!
          const alpha = sa + background
          for (let c = 0; c < 3; c++) {
            canvas[dst + c] = Math.round((pixels[src + c]! * sa + canvas[dst + c]! * background) / alpha)
          }
          canvas[dst + 3] = Math.round(alpha)
        }
      }
    }
    frames.push({ rgba: canvas.slice(), durationMs })
    if (before) canvas = before
    else if (dispose !== 0) {
      for (let row = 0; row < fh; row++) {
        const start = ((y + row) * width + x) * 4
        canvas.fill(0, start, start + fw * 4)
      }
    }
    current = undefined
    options?.onProgress?.(frames.length, frameCount)
    if (frames.length % Math.max(1, options?.yieldEveryFrames ?? 4) === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
  }

  for (const { type, data } of pngChunks(bytes)) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    if (type === 'IHDR') {
      if (header || data.length !== 13) corrupt('Invalid IHDR')
      header = data
      width = view.getUint32(0)
      height = view.getUint32(4)
      if (!width || !height || width > GIF_HARD_MAX_DIMENSION || height > GIF_HARD_MAX_DIMENSION) {
        throw new Error('UNSUPPORTED_RASTER_IMAGE: APNG dimensions exceed import limits')
      }
    } else if (!header) corrupt('Missing IHDR')
    else if (type === 'acTL') {
      if (sawIdat || frameCount || data.length !== 8) corrupt('Invalid acTL')
      frameCount = view.getUint32(0)
      plays = view.getUint32(4)
      if (!frameCount) corrupt('Missing frames')
      if (frameCount > GIF_HARD_MAX_FRAMES || width * height * frameCount > GIF_HARD_MAX_TOTAL_PIXELS) {
        throw new Error('UNSUPPORTED_RASTER_IMAGE: APNG exceeds frame or pixel budget')
      }
      canvas = new Uint8ClampedArray(width * height * 4)
    } else if (type === 'fcTL') {
      if (!frameCount || data.length !== 26 || view.getUint32(0) !== sequence++) corrupt('Invalid fcTL sequence')
      await finishFrame()
      const fw = view.getUint32(4), fh = view.getUint32(8)
      const x = view.getUint32(12), y = view.getUint32(16)
      const dispose = data[24]!, blend = data[25]!
      if (!fw || !fh || x + fw > width || y + fh > height || dispose > 2 || blend > 1) corrupt('Invalid frame rectangle or operation')
      if (!sawIdat && (x !== 0 || y !== 0 || fw !== width || fh !== height || frames.length)) corrupt('Invalid default frame')
      current = { width: fw, height: fh, x, y, dispose, blend,
        durationMs: clampFrameDurationMs(1000 * view.getUint16(20) / (view.getUint16(22) || 100)),
        usesIdat: !sawIdat, parts: [] }
    } else if (type === 'IDAT') {
      if (current && !current.usesIdat) corrupt('Unexpected IDAT')
      sawIdat = true
      current?.parts.push(data)
    } else if (type === 'fdAT') {
      if (!current || current.usesIdat || data.length < 4 || view.getUint32(0) !== sequence++) corrupt('Invalid fdAT sequence')
      current.parts.push(data.subarray(4))
    } else if (!sawIdat && (type === 'PLTE' || type === 'tRNS')) {
      if (data.length > 768 || sharedChunks.length === 2) corrupt('Invalid palette data')
      sharedChunks.push(makePngChunk(type, data))
    } else if (type === 'tEXt' && data.length < 4096) {
      const separator = data.indexOf(0)
      const decoder = new TextDecoder()
      if (separator > 0 && decoder.decode(data.subarray(0, separator)) === DOTDOT_PNG_META_KEYWORD) {
        rawDotDotMetadata = decoder.decode(data.subarray(separator + 1))
      }
    }
  }
  await finishFrame()
  if (!sawIdat || !frames.length || frames.length !== frameCount) corrupt('Unexpected animation frame count')
  options?.signal?.throwIfAborted()
  return { width, height, frames, loopPlayback: plays !== 1,
    finiteLoopCountNote: plays > 1 ? plays : null,
    totalDurationMs: frames.reduce((sum, frame) => sum + frame.durationMs, 0),
    shortDelayFrameCount: 0, rawDotDotMetadata }
}

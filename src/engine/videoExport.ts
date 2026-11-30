import { hexToRgba } from './color'
import { encodeRgbaToPng, upscaleNearestNeighbor } from './compositor'

export interface VideoExportOptions {
  frames1x: ReadonlyArray<{
    rgba: Uint8ClampedArray | Uint8Array
    durationMs: number
  }>
  width1x: number
  height1x: number
  scale?: number
  matteHex?: string
  loopCycles?: number
  /**
   * For MP4 only: when `true`, allows falling back to lossless ISO-BMFF Motion-PNG (`codec_name=png`,
   * playable in VLC / QuickTime / ffmpeg) if native H.264 `MediaRecorder` is unavailable.
   * Defaults to `false` in browser UI so unsupported browsers surface a clear `UnsupportedVideoCodecError`.
   */
  allowMotionPngFallback?: boolean
  signal?: AbortSignal
}

export interface VideoExportResult {
  blob: Blob
  outWidth: number
  outHeight: number
  mimeType: string
  codecNote: string
}

export class UnsupportedVideoCodecError extends Error {
  public readonly format: 'webm' | 'mp4'
  constructor(format: 'webm' | 'mp4', message: string) {
    super(message)
    this.name = 'UnsupportedVideoCodecError'
    this.format = format
  }
}

export const WEBM_CANDIDATE_MIMES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
] as const

export const MP4_CANDIDATE_MIMES = [
  'video/mp4;codecs=avc1.640028',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
] as const

export interface BrowserVideoExportSupport {
  webm: boolean
  mp4: boolean
  webmMime: string | null
  mp4Mime: string | null
}

/**
 * Detect whether the current browser environment supports real `<canvas>` + `MediaRecorder` encoding
 * for WebM (`VP9`/`VP8`) and MP4 (`H.264 / avc1`).
 */
export function getBrowserVideoExportSupport(): BrowserVideoExportSupport {
  if (
    typeof document === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function' ||
    typeof HTMLCanvasElement.prototype.captureStream !== 'function'
  ) {
    return {
      webm: false,
      mp4: false,
      webmMime: null,
      mp4Mime: null,
    }
  }

  const pickSupported = (candidates: readonly string[]): string | null => {
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime
      } catch {
        // ignore
      }
    }
    return null
  }

  const webmMime = pickSupported(WEBM_CANDIDATE_MIMES)
  const mp4Mime = pickSupported(MP4_CANDIDATE_MIMES)

  return {
    webm: Boolean(webmMime),
    mp4: Boolean(mp4Mime),
    webmMime,
    mp4Mime,
  }
}

export function flattenAndPadFrame(
  rgba1x: Uint8ClampedArray | Uint8Array,
  width1x: number,
  height1x: number,
  scale: number,
  matteHex: string,
  requireEvenDims: boolean
): { data: Uint8ClampedArray; width: number; height: number } {
  const upscaled =
    scale === 1
      ? {
          data: new Uint8ClampedArray(rgba1x),
          width: width1x,
          height: height1x,
        }
      : upscaleNearestNeighbor(
          new Uint8ClampedArray(rgba1x),
          width1x,
          height1x,
          scale
        )

  const targetW =
    requireEvenDims && upscaled.width % 2 !== 0
      ? upscaled.width + 1
      : upscaled.width
  const targetH =
    requireEvenDims && upscaled.height % 2 !== 0
      ? upscaled.height + 1
      : upscaled.height

  const matte = hexToRgba(matteHex, 255)
  const out = new Uint8ClampedArray(targetW * targetH * 4)

  // Fill entire frame (including 1px right/bottom even-padding if odd) with matte color
  for (let i = 0; i < out.length; i += 4) {
    out[i] = matte.r
    out[i + 1] = matte.g
    out[i + 2] = matte.b
    out[i + 3] = 255
  }

  for (let y = 0; y < upscaled.height; y++) {
    const srcRow = y * upscaled.width * 4
    const dstRow = y * targetW * 4
    for (let x = 0; x < upscaled.width; x++) {
      const s = srcRow + x * 4
      const d = dstRow + x * 4
      const sa = upscaled.data[s + 3]!
      if (sa === 0) continue
      if (sa === 255) {
        out[d] = upscaled.data[s]!
        out[d + 1] = upscaled.data[s + 1]!
        out[d + 2] = upscaled.data[s + 2]!
        out[d + 3] = 255
      } else {
        const alpha = sa / 255
        const inv = 1 - alpha
        out[d] = Math.round(upscaled.data[s]! * alpha + matte.r * inv)
        out[d + 1] = Math.round(upscaled.data[s + 1]! * alpha + matte.g * inv)
        out[d + 2] = Math.round(upscaled.data[s + 2]! * alpha + matte.b * inv)
        out[d + 3] = 255
      }
    }
  }

  return { data: out, width: targetW, height: targetH }
}

/**
 * Attempt real browser `MediaRecorder` encoding on an offscreen `<canvas>` when supported.
 * Returns `null` if the browser does not support the requested container/codec.
 */
async function tryRecordViaMediaRecorder(
  preparedFrames: ReadonlyArray<{
    data: Uint8ClampedArray
    durationMs: number
  }>,
  width: number,
  height: number,
  candidateMimeTypes: readonly string[],
  outMimeType: string,
  signal?: AbortSignal
): Promise<{ blob: Blob; usedMime: string } | null> {
  if (
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof MediaRecorder.isTypeSupported !== 'function'
  ) {
    return null
  }

  const supportedMime = candidateMimeTypes.find((m) => {
    try {
      return MediaRecorder.isTypeSupported(m)
    } catch {
      return false
    }
  })
  if (!supportedMime) return null

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (
    !ctx ||
    typeof (canvas as HTMLCanvasElement & { captureStream?: unknown })
      .captureStream !== 'function'
  ) {
    return null
  }
  ctx.imageSmoothingEnabled = false

  // Probe whether on-demand `captureStream(0)` + `requestFrame()` is supported
  let stream: MediaStream
  try {
    stream = canvas.captureStream(30)
  } catch {
    return null
  }

  const chunks: BlobPart[] = []
  let recorder: MediaRecorder
  try {
    recorder = new MediaRecorder(stream, {
      mimeType: supportedMime,
      videoBitsPerSecond: Math.max(8_000_000, width * height * 60),
    })
  } catch {
    return null
  }

  const track = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined

  return new Promise<{ blob: Blob; usedMime: string } | null>((resolve, reject) => {
    let settled = false
    const finish = (result: { blob: Blob; usedMime: string } | null) => {
      if (settled) return
      settled = true
      for (const t of stream.getTracks()) {
        try {
          t.stop()
        } catch {
          // ignore
        }
      }
      resolve(result)
    }

    if (signal?.aborted) {
      finish(null)
      return
    }
    const onAbort = () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        // ignore
      }
      settled = true
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data)
    }
    recorder.onerror = () => finish(null)
    recorder.onstop = () => {
      signal?.removeEventListener('abort', onAbort)
      if (chunks.length === 0) {
        finish(null)
        return
      }
      const blob = new Blob(chunks, { type: outMimeType })
      finish(blob.size > 0 ? { blob, usedMime: supportedMime } : null)
    }

    const drawFrame = (rgba: Uint8ClampedArray) => {
      if (typeof ImageData !== 'undefined') {
        const copy = new Uint8ClampedArray(width * height * 4)
        copy.set(rgba)
        ctx.putImageData(new ImageData(copy, width, height), 0, 0)
      }
      track?.requestFrame?.()
    }

    recorder.start()

    void (async () => {
      for (let i = 0; i < preparedFrames.length; i++) {
        if (signal?.aborted) return
        const f = preparedFrames[i]!
        drawFrame(f.data)
        const waitMs = Math.max(16, Math.min(5000, Math.round(f.durationMs)))
        await new Promise((r) => setTimeout(r, waitMs))
      }
      if (recorder.state !== 'inactive') {
        recorder.stop()
      }
    })()
  })
}

// ==================== PURE-TS ISO-BMFF MP4 (`png ` Motion-PNG track) MUXER ====================

function mp4Box(type4: string, ...payloads: Uint8Array[]): Uint8Array {
  const payloadLen = payloads.reduce((s, p) => s + p.length, 0)
  const out = new Uint8Array(8 + payloadLen)
  const view = new DataView(out.buffer)
  view.setUint32(0, out.length, false)
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type4.charCodeAt(i) & 0xff
  }
  let off = 8
  for (const p of payloads) {
    out.set(p, off)
    off += p.length
  }
  return out
}

function mp4FullBox(
  type4: string,
  version: number,
  flags: number,
  ...payloads: Uint8Array[]
): Uint8Array {
  const vf = new Uint8Array(4)
  vf[0] = version & 0xff
  vf[1] = (flags >>> 16) & 0xff
  vf[2] = (flags >>> 8) & 0xff
  vf[3] = flags & 0xff
  return mp4Box(type4, vf, ...payloads)
}

function u32be(v: number): Uint8Array {
  const b = new Uint8Array(4)
  new DataView(b.buffer).setUint32(0, v >>> 0, false)
  return b
}

function asciiBytes(s: string): Uint8Array {
  const b = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff
  return b
}

/**
 * Pure-TS ISO-BMFF `.mp4` muxer (`ftyp` + `mdat` + `moov` with lossless PNG-coded video samples `png `).
 * Playable with zero chroma subsampling blur in VLC, QuickTime, ffmpeg, and professional NLEs;
 * note that HTML5 `<video>` tags and social platforms require H.264 (`avc1`), so browser UI uses
 * native H.264 `MediaRecorder` by default and only uses this muxer when `allowMotionPngFallback` is set.
 */
export function muxLosslessPngFramesToMp4Bytes(
  frames: ReadonlyArray<{ data: Uint8ClampedArray; durationMs: number }>,
  width: number,
  height: number
): Uint8Array {
  const timescale = 1000 // 1 unit = 1 ms
  const pngSamples = frames.map((f) => ({
    bytes: encodeRgbaToPng(f.data, width, height),
    durationMs: Math.max(10, Math.round(f.durationMs || 100)),
  }))
  const totalDuration = pngSamples.reduce((s, x) => s + x.durationMs, 0)

  const ftyp = mp4Box(
    'ftyp',
    asciiBytes('isom'),
    u32be(0x00000200),
    asciiBytes('isomiso2mp41')
  )

  const mdatPayloadLen = pngSamples.reduce((s, x) => s + x.bytes.length, 0)
  const mdatHeaderSize = 8
  const mdatStartOffset = ftyp.length
  const sampleOffsets: number[] = []
  let runningOff = mdatStartOffset + mdatHeaderSize
  for (const s of pngSamples) {
    sampleOffsets.push(runningOff)
    runningOff += s.bytes.length
  }

  const mdat = new Uint8Array(mdatHeaderSize + mdatPayloadLen)
  new DataView(mdat.buffer).setUint32(0, mdat.length, false)
  mdat.set(asciiBytes('mdat'), 4)
  let writeOff = 8
  for (const s of pngSamples) {
    mdat.set(s.bytes, writeOff)
    writeOff += s.bytes.length
  }

  const mvhdBody = new Uint8Array(96)
  const mvhdView = new DataView(mvhdBody.buffer)
  mvhdView.setUint32(8, timescale, false)
  mvhdView.setUint32(12, totalDuration, false)
  mvhdView.setUint32(16, 0x00010000, false)
  mvhdView.setUint16(20, 0x0100, false)
  mvhdView.setUint32(32, 0x00010000, false)
  mvhdView.setUint32(48, 0x00010000, false)
  mvhdView.setUint32(64, 0x40000000, false)
  mvhdView.setUint32(92, 2, false)
  const mvhd = mp4FullBox('mvhd', 0, 0, mvhdBody)

  const tkhdBody = new Uint8Array(80)
  const tkhdView = new DataView(tkhdBody.buffer)
  tkhdView.setUint32(8, 1, false)
  tkhdView.setUint32(16, totalDuration, false)
  tkhdView.setUint32(36, 0x00010000, false)
  tkhdView.setUint32(52, 0x00010000, false)
  tkhdView.setUint32(68, 0x40000000, false)
  tkhdView.setUint32(72, (width << 16) >>> 0, false)
  tkhdView.setUint32(76, (height << 16) >>> 0, false)
  const tkhd = mp4FullBox('tkhd', 0, 3, tkhdBody)

  const mdhdBody = new Uint8Array(20)
  const mdhdView = new DataView(mdhdBody.buffer)
  mdhdView.setUint32(8, timescale, false)
  mdhdView.setUint32(12, totalDuration, false)
  mdhdView.setUint16(16, 0x55c4, false)
  const mdhd = mp4FullBox('mdhd', 0, 0, mdhdBody)

  const hdlrBody = new Uint8Array(21)
  hdlrBody.set(asciiBytes('vide'), 4)
  hdlrBody.set(asciiBytes('dotdot\0'), 14)
  const hdlr = mp4FullBox('hdlr', 0, 0, hdlrBody)

  const vmhd = mp4FullBox('vmhd', 0, 1, new Uint8Array(8))
  const urlBox = mp4FullBox('url ', 0, 1)
  const dref = mp4FullBox('dref', 0, 0, u32be(1), urlBox)
  const dinf = mp4Box('dinf', dref)

  const visualEntry = new Uint8Array(78)
  const veView = new DataView(visualEntry.buffer)
  veView.setUint16(6, 1, false)
  veView.setUint16(24, width, false)
  veView.setUint16(26, height, false)
  veView.setUint32(28, 0x00480000, false)
  veView.setUint32(32, 0x00480000, false)
  veView.setUint16(40, 1, false)
  visualEntry[42] = 3
  visualEntry.set(asciiBytes('PNG'), 43)
  veView.setUint16(74, 0x0018, false)
  veView.setInt16(76, -1, false)
  const pngSampleEntry = mp4Box('png ', visualEntry)
  const stsd = mp4FullBox('stsd', 0, 0, u32be(1), pngSampleEntry)

  const sttsEntries = new Uint8Array(4 + pngSamples.length * 8)
  const sttsView = new DataView(sttsEntries.buffer)
  sttsView.setUint32(0, pngSamples.length, false)
  for (let i = 0; i < pngSamples.length; i++) {
    sttsView.setUint32(4 + i * 8, 1, false)
    sttsView.setUint32(8 + i * 8, pngSamples[i]!.durationMs, false)
  }
  const stts = mp4FullBox('stts', 0, 0, sttsEntries)

  const stscBody = new Uint8Array(16)
  const stscView = new DataView(stscBody.buffer)
  stscView.setUint32(0, 1, false)
  stscView.setUint32(4, 1, false)
  stscView.setUint32(8, 1, false)
  stscView.setUint32(12, 1, false)
  const stsc = mp4FullBox('stsc', 0, 0, stscBody)

  const stszBody = new Uint8Array(8 + pngSamples.length * 4)
  const stszView = new DataView(stszBody.buffer)
  stszView.setUint32(0, 0, false)
  stszView.setUint32(4, pngSamples.length, false)
  for (let i = 0; i < pngSamples.length; i++) {
    stszView.setUint32(8 + i * 4, pngSamples[i]!.bytes.length, false)
  }
  const stsz = mp4FullBox('stsz', 0, 0, stszBody)

  const stcoBody = new Uint8Array(4 + sampleOffsets.length * 4)
  const stcoView = new DataView(stcoBody.buffer)
  stcoView.setUint32(0, sampleOffsets.length, false)
  for (let i = 0; i < sampleOffsets.length; i++) {
    stcoView.setUint32(4 + i * 4, sampleOffsets[i]!, false)
  }
  const stco = mp4FullBox('stco', 0, 0, stcoBody)

  const stbl = mp4Box('stbl', stsd, stts, stsc, stsz, stco)
  const minf = mp4Box('minf', vmhd, dinf, stbl)
  const mdia = mp4Box('mdia', mdhd, hdlr, minf)
  const trak = mp4Box('trak', tkhd, mdia)
  const moov = mp4Box('moov', mvhd, trak)

  const total = ftyp.length + mdat.length + moov.length
  const out = new Uint8Array(total)
  out.set(ftyp, 0)
  out.set(mdat, ftyp.length)
  out.set(moov, ftyp.length + mdat.length)
  return out
}

/**
 * Export animation frames to a `.webm` (`video/webm`) Blob via browser `MediaRecorder` (`VP9` / `VP8`)!
 * - Nearest-neighbor integer scaling is performed on CPU before drawing onto `<canvas>` (`imageSmoothingEnabled = false`).
 * - Throws `UnsupportedVideoCodecError` if the current browser does not support WebM `MediaRecorder`
 *   (never silently outputs an invalid/corrupt file).
 */
export async function encodeFramesToWebmBlob(
  options: VideoExportOptions
): Promise<VideoExportResult> {
  const scale = Math.max(1, Math.trunc(options.scale ?? 1))
  const matteHex = options.matteHex ?? '#221E2E'
  const cycles = Math.max(1, Math.min(8, Math.trunc(options.loopCycles ?? 1)))

  const baseFrames =
    options.frames1x.length > 0
      ? options.frames1x
      : [
          {
            rgba: new Uint8ClampedArray(options.width1x * options.height1x * 4),
            durationMs: 100,
          },
        ]

  const preparedBase = baseFrames.map((f) => ({
    ...flattenAndPadFrame(
      f.rgba,
      options.width1x,
      options.height1x,
      scale,
      matteHex,
      true // Align to even dimensions so YUV420 2x2 chroma blocks align cleanly
    ),
    durationMs: Math.max(16, Math.round(f.durationMs || 100)),
  }))

  const outWidth = preparedBase[0]!.width
  const outHeight = preparedBase[0]!.height
  const expandedFrames = Array.from({ length: cycles }, () => preparedBase).flat()

  const recorded = await tryRecordViaMediaRecorder(
    expandedFrames,
    outWidth,
    outHeight,
    WEBM_CANDIDATE_MIMES,
    'video/webm',
    options.signal
  )
  if (recorded) {
    return {
      blob: recorded.blob,
      outWidth,
      outHeight,
      mimeType: 'video/webm',
      codecNote: recorded.usedMime,
    }
  }

  throw new UnsupportedVideoCodecError(
    'webm',
    'お使いのブラウザーは WebM (VP9/VP8) 動画エンコードに対応していません。MP4、または無劣化フルカラーの APNG / GIF 出力をご利用ください。'
  )
}

/**
 * Export animation frames to a `.mp4` (`video/mp4`) Blob!
 * - Pads odd dimensions to even (`H.264 / YUV420` requirement).
 * - Uses native `MediaRecorder('video/mp4;codecs=avc1...')` when supported (Safari / iOS Safari / Chrome 126+ / Edge 126+).
 * - If H.264 `MediaRecorder` is unavailable, throws `UnsupportedVideoCodecError` by default unless `allowMotionPngFallback` is explicitly enabled.
 */
export async function encodeFramesToMp4Blob(
  options: VideoExportOptions
): Promise<VideoExportResult> {
  const scale = Math.max(1, Math.trunc(options.scale ?? 1))
  const matteHex = options.matteHex ?? '#221E2E'
  const cycles = Math.max(1, Math.min(8, Math.trunc(options.loopCycles ?? 1)))

  const baseFrames =
    options.frames1x.length > 0
      ? options.frames1x
      : [
          {
            rgba: new Uint8ClampedArray(options.width1x * options.height1x * 4),
            durationMs: 100,
          },
        ]

  const preparedBase = baseFrames.map((f) => ({
    ...flattenAndPadFrame(
      f.rgba,
      options.width1x,
      options.height1x,
      scale,
      matteHex,
      true
    ),
    durationMs: Math.max(16, Math.round(f.durationMs || 100)),
  }))

  const outWidth = preparedBase[0]!.width
  const outHeight = preparedBase[0]!.height
  const expandedFrames = Array.from({ length: cycles }, () => preparedBase).flat()

  const recorded = await tryRecordViaMediaRecorder(
    expandedFrames,
    outWidth,
    outHeight,
    MP4_CANDIDATE_MIMES,
    'video/mp4',
    options.signal
  )
  if (recorded) {
    return {
      blob: recorded.blob,
      outWidth,
      outHeight,
      mimeType: 'video/mp4',
      codecNote: recorded.usedMime,
    }
  }

  if (options.allowMotionPngFallback) {
    const mp4Bytes = muxLosslessPngFramesToMp4Bytes(
      expandedFrames,
      outWidth,
      outHeight
    )
    return {
      blob: new Blob([mp4Bytes.slice().buffer], { type: 'video/mp4' }),
      outWidth,
      outHeight,
      mimeType: 'video/mp4',
      codecNote: 'video/mp4;codecs=png (Motion-PNG lossless)',
    }
  }

  throw new UnsupportedVideoCodecError(
    'mp4',
    'お使いのブラウザーは MP4 (H.264) 動画エンコードに対応していません。WebM、または無劣化フルカラーの APNG / GIF 出力をご利用ください。'
  )
}

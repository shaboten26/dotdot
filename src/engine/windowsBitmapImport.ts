import { DOTDOT_PNG_META_KEYWORD } from './compositor'
import { decodePngLossless, PNG_SIG, type DecodedPngImage } from './pngImport'

function corrupt(reason: string): never {
  throw new Error(`CORRUPT_WINDOWS_IMAGE: ${reason}`)
}

function unsupported(reason: string): never {
  throw new Error(`UNSUPPORTED_RASTER_IMAGE: ${reason}`)
}

function decodeDib(bytes: Uint8Array, offset: number, bitmapOffset?: number, icon?: { width: number; height: number }): DecodedPngImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (offset + 4 > bytes.length) corrupt('Missing DIB header')
  const header = view.getUint32(offset, true)
  if (![12, 40, 52, 56, 108, 124].includes(header)) unsupported('Unsupported DIB header')
  if (offset + header > bytes.length) corrupt('Truncated DIB header')
  const core = header === 12
  const width = core ? view.getUint16(offset + 4, true) : view.getInt32(offset + 4, true)
  const rawHeight = core ? view.getUint16(offset + 6, true) : view.getInt32(offset + 8, true)
  const height = Math.abs(rawHeight) / (icon ? 2 : 1)
  const bpp = view.getUint16(offset + (core ? 10 : 14), true)
  const planes = view.getUint16(offset + (core ? 8 : 12), true)
  const compression = core ? 0 : view.getUint32(offset + 16, true)
  if (planes !== 1 || width <= 0 || !Number.isInteger(height) || height <= 0) corrupt('Invalid bitmap geometry')
  if (width > 4096 || height > 4096) unsupported('Bitmap exceeds import dimensions')
  if (icon && (width !== icon.width || height !== icon.height)) corrupt('ICO directory and DIB size differ')
  if (![1, 4, 8, 16, 24, 32].includes(bpp) || ![0, 3, 6].includes(compression) ||
      (compression !== 0 && bpp !== 16 && bpp !== 32)) unsupported('Unsupported BMP compression or bit depth')

  let paletteOffset = offset + header
  function channel(mask: number) {
    const shift = mask ? 31 - Math.clz32(mask & -mask) : 0
    const max = mask >>> shift
    return (pixel: number) => max ? Math.round(((pixel & mask) >>> shift) * 255 / max) : 0
  }
  let masks = bpp === 16 ? [0x7c00, 0x03e0, 0x001f, 0] : [0x00ff0000, 0x0000ff00, 0x000000ff, 0]
  if (compression !== 0) {
    const maskOffset = offset + 40
    const explicitAlpha = compression === 6 || header >= 56
    const maskEnd = maskOffset + (explicitAlpha ? 16 : 12)
    if (maskEnd > bytes.length || (header !== 40 && maskEnd > paletteOffset)) corrupt('Truncated color masks')
    masks = [0, 4, 8, 12].map((pos) => pos === 12 && !explicitAlpha ? 0 : view.getUint32(maskOffset + pos, true))
    paletteOffset = Math.max(paletteOffset, maskEnd)
  }
  const [red, green, blue, alpha] = masks.map(channel)
  const paletteCount = bpp <= 8 ? (core ? 0 : view.getUint32(offset + 32, true)) || (1 << bpp) : 0
  const paletteStride = core ? 3 : 4
  const paletteEnd = paletteOffset + paletteCount * paletteStride
  const start = bitmapOffset ?? paletteEnd
  const stride = Math.ceil(width * bpp / 32) * 4
  const pixelEnd = start + height * stride
  if (paletteCount > (1 << Math.min(8, bpp)) || start < paletteEnd || pixelEnd > bytes.length) corrupt('Invalid palette or truncated pixels')

  const scale = !icon && bpp === 32 && compression === 0 && bytes.length === pixelEnd + 12 &&
    new TextDecoder().decode(bytes.subarray(pixelEnd, pixelEnd + 8)) === 'DOTBMP01'
    ? view.getUint32(pixelEnd + 8, true) : 0
  const dotdotMetadata = scale > 0 && width % scale === 0 && height % scale === 0
  const textChunks: DecodedPngImage['textChunks'] = dotdotMetadata ? {
    [DOTDOT_PNG_META_KEYWORD]: JSON.stringify({ app: 'dotdot', version: 1,
      originalWidth: width / scale, originalHeight: height / scale, scale }),
  } : {}
  const data = new Uint8ClampedArray(width * height * 4)
  let nonzeroAlpha = false
  for (let y = 0; y < height; y++) {
    const row = start + (rawHeight < 0 ? y : height - 1 - y) * stride
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4
      const src = row + Math.floor(x * bpp / 8)
      if (bpp <= 8) {
        const index = (bytes[src]! >> (8 - bpp - (x * bpp) % 8)) & ((1 << bpp) - 1)
        if (index >= paletteCount) corrupt('Palette index out of bounds')
        const p = paletteOffset + index * paletteStride
        data[dst] = bytes[p + 2]!
        data[dst + 1] = bytes[p + 1]!
        data[dst + 2] = bytes[p]!
        data[dst + 3] = 255
      } else if (bpp === 24) {
        data[dst] = bytes[src + 2]!
        data[dst + 1] = bytes[src + 1]!
        data[dst + 2] = bytes[src]!
        data[dst + 3] = 255
      } else {
        const pixel = bpp === 32 ? view.getUint32(src, true) : view.getUint16(src, true)
        const a = masks[3] ? alpha!(pixel) : bpp === 32 && compression === 0 ? pixel >>> 24 : 255
        data[dst] = red!(pixel)
        data[dst + 1] = green!(pixel)
        data[dst + 2] = blue!(pixel)
        data[dst + 3] = a
        nonzeroAlpha ||= a !== 0
      }
    }
  }
  const legacyAlpha = bpp === 32 && compression === 0
  // In BI_RGB the high byte is often unused. Keep nonzero alpha used by dotdot exports.
  if (legacyAlpha && !nonzeroAlpha && !dotdotMetadata) {
    for (let i = 3; i < data.length; i += 4) data[i] = 255
  }
  const maskStride = Math.ceil(width / 32) * 4
  if (icon && !(masks[3] || (legacyAlpha && nonzeroAlpha))) {
    if (pixelEnd + height * maskStride > bytes.length) corrupt('Truncated ICO transparency mask')
    for (let y = 0; y < height; y++) {
      const row = pixelEnd + (rawHeight < 0 ? y : height - 1 - y) * maskStride
      for (let x = 0; x < width; x++) {
        if (bytes[row + (x >> 3)]! & (128 >> (x & 7))) data[(y * width + x) * 4 + 3] = 0
      }
    }
  }
  return { width, height, data, textChunks }
}

export function decodeBmp(bytes: Uint8Array): DecodedPngImage {
  if (bytes.length < 26 || bytes[0] !== 0x42 || bytes[1] !== 0x4d) corrupt('Invalid BMP header')
  return decodeDib(bytes, 14, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(10, true))
}

/** Multi-size icons are variants, not animation frames. Use the largest supported image. */
export function decodeIco(bytes: Uint8Array): DecodedPngImage {
  if (bytes.length < 22 || bytes[0] || bytes[1] || bytes[2] !== 1 || bytes[3]) corrupt('Invalid ICO header')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint16(4, true)
  const end = 6 + count * 16
  if (!count || count > 256 || end > bytes.length) corrupt('Invalid ICO directory')
  const entries = Array.from({ length: count }, (_, index) => {
    const pos = 6 + index * 16
    return { width: bytes[pos] || 256, height: bytes[pos + 1] || 256,
      depth: view.getUint16(pos + 6, true), size: view.getUint32(pos + 8, true), offset: view.getUint32(pos + 12, true) }
  }).sort((a, b) => b.width * b.height - a.width * a.height || b.depth - a.depth)
  let lastError: unknown
  for (const entry of entries) {
    try {
      if (entry.offset < end || !entry.size || entry.offset + entry.size > bytes.length) corrupt('ICO image outside file')
      const payload = bytes.subarray(entry.offset, entry.offset + entry.size)
      if (!PNG_SIG.every((byte, index) => payload[index] === byte)) return decodeDib(payload, 0, undefined, entry)
      if (payload.length < 33) corrupt('Truncated PNG icon')
      const pngView = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
      if (pngView.getUint32(16) !== entry.width || pngView.getUint32(20) !== entry.height) corrupt('ICO directory and PNG size differ')
      const image = decodePngLossless(payload, { boundInflate: true })
      if (image.width !== entry.width || image.height !== entry.height) corrupt('Invalid PNG icon dimensions')
      return image
    } catch (error) { lastError = error }
  }
  throw lastError
}

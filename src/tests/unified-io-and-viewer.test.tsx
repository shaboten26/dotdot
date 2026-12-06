import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { unzipSync, zlibSync } from 'fflate'
import { App } from '../App'
import { db, resetAllAppData } from '../db/database'
import { encodeFramesToApngBytes, makePngChunk } from '../engine/apngEncoder'
import { decodeApngAnimation } from '../engine/apngImport'
import { decodeBmp, decodeIco } from '../engine/windowsBitmapImport'
import { PNG_SIG, inspectStillImageForImport } from '../engine/pngImport'
import { inspectRasterAnimation, prepareImportedGifAsIndexed } from '../engine/gifImport'
import { encodeRgbaToPng, upscaleNearestNeighbor } from '../engine/compositor'
import { encodeAnimatedGifSync } from '../engine/gifEncoder'
import { encodeAsepriteBytes } from '../engine/aseprite'
import {
  encodeFramesToAnimatedSvg,
  encodeNumberedPngFramesZip,
  encodeRgba1xToIco,
  encodeRgbaToBmp32,
  encodeRgbaToCrispSvg,
} from '../engine/multiFormatExport'
import { detectArtworkFileKind } from '../components/common/UnifiedImportModal'
import { normalizeProjectPalette } from '../engine/indexedPalette'

describe('Unified Import, Multi-Format Export & Animated Detail Viewer (v2.6.x)', () => {
  beforeEach(async () => {
    await resetAllAppData(db)
  })

  afterEach(async () => {
    cleanup()
    await resetAllAppData(db)
  })

  it('1. Multi-Format Export Encoders: encodes crisp SVG, animated CSS-keyframe SVG, 32-bit BGRA BMP, ICO (<=256px), and numbered PNG ZIP accurately', () => {
    const rgba1x = new Uint8ClampedArray(4 * 4 * 4)
    // Red horizontal run at row 0 (x=0..2), Semi-transparent Teal at (3,3)
    for (let x = 0; x < 3; x++) {
      const i = x * 4
      rgba1x[i] = 255
      rgba1x[i + 1] = 0
      rgba1x[i + 2] = 0
      rgba1x[i + 3] = 255
    }
    const last = (3 * 4 + 3) * 4
    rgba1x[last] = 0
    rgba1x[last + 1] = 180
    rgba1x[last + 2] = 160
    rgba1x[last + 3] = 128

    // Crisp SVG merges horizontal run into width="3"
    const svg = encodeRgbaToCrispSvg(rgba1x, 4, 4, 10)
    expect(svg).toContain('shape-rendering="crispEdges"')
    expect(svg).toContain('width="40" height="40" viewBox="0 0 4 4"')
    expect(svg).toContain('<rect x="0" y="0" width="3" height="1" fill="#FF0000"/>')
    expect(svg).toContain('fill-opacity="0.502"')

    // Animated SVG generates CSS step-end keyframes for 2 frames
    const frame2 = new Uint8ClampedArray(4 * 4 * 4)
    frame2.set([30, 120, 255, 255], (1 * 4 + 1) * 4)
    const animSvg = encodeFramesToAnimatedSvg(
      [
        { rgba: rgba1x, durationMs: 120 },
        { rgba: frame2, durationMs: 180 },
      ],
      4,
      4,
      8,
      true
    )
    expect(animSvg).toContain('@keyframes dotdot-f0')
    expect(animSvg).toContain('@keyframes dotdot-f1')
    expect(animSvg).toContain('300ms step-end infinite')

    // 32-bit BMP ('BM' header + 54-byte offset + bottom-up BGRA)
    const bmp = encodeRgbaToBmp32(rgba1x, 4, 4)
    expect(bmp[0]).toBe(0x42) // 'B'
    expect(bmp[1]).toBe(0x4d) // 'M'
    expect(bmp.length).toBe(54 + 4 * 4 * 4)

    // ICO clamps maximum dimensions <= 256x256px and embeds PNG payload
    const { icoBytes, icoWidth, icoHeight } = encodeRgba1xToIco(rgba1x, 4, 4, 100)
    expect(icoWidth).toBe(256)
    expect(icoHeight).toBe(256)
    expect(icoBytes[2]).toBe(1) // ICO type = 1
    expect(icoBytes[6]).toBe(0) // 0 means 256px in ICO spec
    expect(icoBytes[22]).toBe(0x89) // Embedded PNG magic byte

    // Numbered PNG ZIP bundles all frames with duration labels
    const zipBytes = encodeNumberedPngFramesZip(
      'hero',
      [
        { rgba: rgba1x, durationMs: 100 },
        { rgba: frame2, durationMs: 250 },
      ],
      4,
      4,
      2,
      true
    )
    const unzipped = unzipSync(zipBytes)
    expect(Object.keys(unzipped).sort()).toEqual([
      'hero_001_100ms.png',
      'hero_002_250ms.png',
    ])
  })

  it('2. Auto-Detection (`detectArtworkFileKind`): distinguishes PNG, GIF89a/87a, and Aseprite by magic header even with mismatched extensions', () => {
    const pngBytes = encodeRgbaToPng(new Uint8ClampedArray(16), 2, 2)
    const gifBytes = encodeAnimatedGifSync({
      width: 2,
      height: 2,
      frames: [{ rgba: new Uint8ClampedArray(16), durationMs: 100 }],
    }).gif
    const pal = normalizeProjectPalette({
      name: 'Test',
      colors: ['#000000', '#FF0000'],
    })
    const aseRes = encodeAsepriteBytes({
      width: 2,
      height: 2,
      layerMetas: [
        {
          id: 'l1',
          name: 'Layer 1',
          visible: true,
          locked: false,
          opacity: 100,
          blendMode: 'normal',
          clipping: false,
        },
      ],
      frames: [{ id: 'f1', durationMs: 100 }],
      cels: {},
      celBuffers: {},
      palette: pal,
      paletteColors: pal.colors,
    })

    expect(detectArtworkFileKind('renamed.bin', pngBytes)).toBe('png')
    expect(detectArtworkFileKind('renamed.bin', gifBytes)).toBe('gif')
    expect(detectArtworkFileKind('renamed.bin', aseRes.bytes)).toBe('aseprite')
    expect(detectArtworkFileKind('unknown.txt', new Uint8Array([1, 2, 3]))).toBeNull()
  })

  const pixels = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 128, 0, 0, 255, 255])

  it('restores dotdot BMP and ICO exports and detects older exact block scaling', () => {
    const enlarged = upscaleNearestNeighbor(pixels, 2, 2, 3)
    const bmp = encodeRgbaToBmp32(enlarged.data, 6, 6, 3)
    const ico = encodeRgba1xToIco(pixels, 2, 2, 3).icoBytes
    expect(detectArtworkFileKind('renamed.bin', bmp)).toBe('bmp')
    expect(detectArtworkFileKind('renamed.bin', ico)).toBe('ico')
    for (const decoded of [decodeBmp(bmp), decodeIco(ico)]) {
      expect(decoded.data).toEqual(enlarged.data)
      expect(inspectStillImageForImport(decoded)).toMatchObject({ confidence: 'metadata', recommendedScale: 3 })
    }
    expect(inspectStillImageForImport(decodeBmp(encodeRgbaToBmp32(enlarged.data, 6, 6))))
      .toMatchObject({ confidence: 'heuristic', recommendedScale: 3 })
    const empty = new Uint8ClampedArray(6 * 6 * 4)
    expect(decodeBmp(encodeRgbaToBmp32(empty, 6, 6, 3)).data).toEqual(empty)
    expect(() => decodeBmp(bmp.subarray(0, 55))).toThrow('CORRUPT_')
    expect(() => decodeIco(ico.subarray(0, 50))).toThrow('CORRUPT_')
  })

  it('imports top-down padded 24-bit BMP and legacy DIB-encoded ICO transparency', () => {
    const bmp = new Uint8Array(62)
    const view = new DataView(bmp.buffer)
    bmp.set([0x42, 0x4d])
    view.setUint32(10, 54, true)
    view.setUint32(14, 40, true)
    view.setInt32(18, 1, true)
    view.setInt32(22, -2, true)
    view.setUint16(26, 1, true)
    view.setUint16(28, 24, true)
    bmp.set([0, 0, 255, 0, 255, 0, 0, 0], 54)
    expect([...decodeBmp(bmp).data]).toEqual([255, 0, 0, 255, 0, 0, 255, 255])

    const ico = new Uint8Array(22 + 40 + 8)
    const iconView = new DataView(ico.buffer)
    ico.set([0, 0, 1, 0, 1, 0, 2, 1])
    iconView.setUint32(14, 48, true)
    iconView.setUint32(18, 22, true)
    iconView.setUint32(22, 40, true)
    iconView.setInt32(26, 2, true)
    iconView.setInt32(30, 2, true)
    iconView.setUint16(34, 1, true)
    iconView.setUint16(36, 24, true)
    // Two 24-bit pixels require eight bytes before the four-byte AND mask.
    const complete = new Uint8Array(ico.length + 4)
    complete.set(ico)
    new DataView(complete.buffer).setUint32(14, 52, true)
    complete.set([0, 0, 255, 255, 0, 0, 0, 0, 0x40, 0, 0, 0], 62)
    expect([...decodeIco(complete).data]).toEqual([255, 0, 0, 255, 0, 0, 255, 0])
  })

  it('restores animated .png at original resolution and creates timed frames in IndexedDB', async () => {
    const frames1x = [{ rgba: pixels, durationMs: 75 }, { rgba: pixels.slice().reverse(), durationMs: 135 }]
    const bytes = encodeFramesToApngBytes({ width1x: 2, height1x: 2, frames1x, scale: 4, loop: false }).bytes
    expect(detectArtworkFileKind('anim.png', bytes)).toBe('apng')
    const decoded = await decodeApngAnimation(bytes)
    const inspection = inspectRasterAnimation(decoded)
    expect(inspection).toMatchObject({ confidence: 'metadata', recommendedScale: 4 })
    expect(decoded.frames[0]?.rgba).toEqual(upscaleNearestNeighbor(pixels, 2, 2, 4).data)
    const prepared = prepareImportedGifAsIndexed(decoded, inspection.recommendedScale)
    expect(prepared).toMatchObject({ width: 2, height: 2, loopPlayback: false })
    expect(prepared.frames.map((frame) => frame.durationMs)).toEqual([75, 135])
    window.history.pushState({}, '', '/')
    render(<App />)
    const importButton = await screen.findByTestId('gallery-import-menu-btn')
    expect(importButton.textContent).toBe('ファイルを読み込む')
    fireEvent.click(importButton)
    expect((await screen.findByTestId('unified-import-choose-btn')).textContent).toBe('ファイルを読み込む')
    const input = await screen.findByTestId<HTMLInputElement>('unified-import-file-input')
    expect(input.accept.split(',').filter((type) => type.startsWith('.'))).toEqual([
      '.png', '.apng', '.gif', '.bmp', '.ico', '.ase', '.aseprite', '.dotdot',
    ])
    const file = new File([bytes.slice().buffer], 'anim.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [file] } })
    expect((await screen.findByTestId('import-gif-after-size')).textContent).toContain('2 × 2')
    fireEvent.click(screen.getByTestId('unified-import-confirm-btn'))
    await waitFor(async () => {
      const project = await db.projects.toCollection().first()
      expect(project).toMatchObject({ width: 2, height: 2, loopPlayback: false })
      expect(project?.frames?.map((frame) => frame.durationMs)).toEqual([75, 135])
    })
  })

  it('composites partial APNG frames over prior pixels and restores previous disposal', async () => {
    const ihdr = Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0)
    function control(sequence: number, x: number, dispose: number, blend: number) {
      const data = new Uint8Array(26)
      const v = new DataView(data.buffer)
      v.setUint32(0, sequence)
      v.setUint32(4, 1)
      v.setUint32(8, 1)
      v.setUint32(12, x)
      v.setUint16(20, 5)
      data[24] = dispose
      data[25] = blend
      return makePngChunk('fcTL', data)
    }
    function frameData(sequence: number, rgba: number[]) {
      const compressed = zlibSync(Uint8Array.of(0, ...rgba))
      const bytes = new Uint8Array(4 + compressed.length)
      new DataView(bytes.buffer).setUint32(0, sequence)
      bytes.set(compressed, 4)
      return makePngChunk('fdAT', bytes)
    }
    const bytes = Uint8Array.from([
      ...PNG_SIG, ...makePngChunk('IHDR', ihdr),
      ...makePngChunk('acTL', Uint8Array.of(0, 0, 0, 3, 0, 0, 0, 0)),
      ...makePngChunk('IDAT', zlibSync(Uint8Array.of(0, 0, 255, 0, 255, 0, 255, 0, 255))),
      ...control(0, 0, 0, 0), ...frameData(1, [255, 0, 0, 255]),
      ...control(2, 0, 2, 1), ...frameData(3, [0, 0, 255, 128]),
      ...control(4, 1, 0, 0), ...frameData(5, [255, 255, 255, 255]),
      ...makePngChunk('IEND', new Uint8Array()),
    ])
    const decoded = await decodeApngAnimation(bytes)
    expect(decoded.frames.map((frame) => [...frame.rgba])).toEqual([
      [255, 0, 0, 255, 0, 0, 0, 0], [127, 0, 128, 255, 0, 0, 0, 0],
      [255, 0, 0, 255, 255, 255, 255, 255],
    ])
    expect(decoded.frames[0]?.durationMs).toBe(50)
    await expect(decodeApngAnimation(bytes.subarray(0, bytes.length - 3))).rejects.toThrow('CORRUPT_APNG')
  })

  it('3. Editor & Detail UX: hides Editor 3-line imports, shows `画像を出力` for 1f vs `アニメーションを出力` + `このフレームを出力` for >=2f, and animates multi-frame Detail preview', async () => {
    window.history.pushState({}, '', '/')
    render(<App />)

    // Create 16x16 artwork
    fireEvent.click(await screen.findByTestId('empty-create-artwork-btn'))
    fireEvent.click(screen.getByTestId('builtin-preset-16x16'))
    fireEvent.click(screen.getByTestId('confirm-create-artwork-btn'))
    await screen.findByTestId('workspace-tab-tools')

    // 1-frame Editor 3-line menu: NO import items, shows `画像を出力`, NO `このフレームを出力`, NO `スプライトシート出力`
    fireEvent.click(screen.getByTestId('editor-menu-btn'))
    expect(screen.queryByTestId('editor-import-png-btn')).toBeNull()
    expect(screen.queryByTestId('editor-import-gif-btn')).toBeNull()
    expect(screen.queryByTestId('editor-import-aseprite-btn')).toBeNull()
    expect(screen.queryByTestId('editor-export-current-frame-btn')).toBeNull()
    expect(screen.queryByTestId('editor-export-spritesheet-btn')).toBeNull()
    const editorExport1f = screen.getByTestId('editor-export-btn')
    expect(editorExport1f.textContent).toContain('画像を出力')

    // Open `画像を出力` modal -> default format is PNG, and SVG/WebP/BMP/JPEG/ICO options exist
    fireEvent.click(editorExport1f)
    expect(await screen.findByTestId('unified-export-modal')).toBeTruthy()
    const formatSelectBtn = screen.getByTestId('export-format-select')
    expect(formatSelectBtn.textContent).toContain('PNG')
    fireEvent.click(formatSelectBtn)
    expect(await screen.findByText(/SVG（ベクター/)).toBeTruthy()
    expect(screen.getByText(/WebP/)).toBeTruthy()
    expect(screen.getByText(/BMP/)).toBeTruthy()
    expect(screen.getByText(/ICO/)).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })

    // Paint Frame 1 and add Frame 2 -> becomes 2-frame animation
    const drawBtn = screen.getByTestId('draw-button')
    fireEvent.pointerDown(drawBtn, { pointerId: 1, pointerType: 'touch' })
    fireEvent.pointerUp(drawBtn, { pointerId: 1, pointerType: 'touch' })
    fireEvent.click(screen.getByTestId('workspace-tab-layers'))
    fireEvent.click(await screen.findByTestId('add-first-frame-btn'))
    await screen.findByTestId('workspace-tab-timeline')

    // 2-frame Editor 3-line menu: shows `アニメーションを出力` AND `このフレームを出力`!
    fireEvent.click(screen.getByTestId('editor-menu-btn'))
    const editorExportAnim = await screen.findByTestId('editor-export-btn')
    expect(editorExportAnim.textContent).toContain('アニメーションを出力')
    const currentFrameBtn = screen.getByTestId('editor-export-current-frame-btn')
    expect(currentFrameBtn.textContent).toContain('このフレームを出力')

    // Clicking `このフレームを出力` opens still export modal (default PNG, no Aseprite project option)
    fireEvent.click(currentFrameBtn)
    expect(await screen.findByTestId('unified-export-modal')).toBeTruthy()
    expect(screen.getByTestId('export-format-select').textContent).toContain('PNG')
    fireEvent.keyDown(window, { key: 'Escape' })

    // Navigate to Project Viewing Screen (`/project/:id`) for this 2-frame animation
    fireEvent.click(screen.getByTestId('editor-menu-btn'))
    fireEvent.click(await screen.findByTestId('editor-view-detail-btn'))

    // Detail screen shows animated preview (`data-animated="true"`), `frameCount = 2`, Sprite Sheet button, and `アニメーションを出力` (default GIF + Animated SVG option)
    await waitFor(() => {
      expect(screen.getByTestId('detail-project-size').textContent).not.toBe('—')
    })
    const detailPreviewImg = await screen.findByTestId('detail-preview-img')
    await waitFor(() => {
      expect(detailPreviewImg.getAttribute('data-animated')).toBe('true')
    })
    expect(screen.getByTestId('detail-frame-count').textContent).toBe('2')
    expect(screen.getByTestId('detail-export-spritesheet-btn')).toBeTruthy()
    const detailAnimExportBtn = screen.getByTestId('detail-export-btn')
    expect(detailAnimExportBtn.textContent).toContain('アニメーションを出力')

    fireEvent.click(detailAnimExportBtn)
    expect(await screen.findByTestId('unified-export-modal')).toBeTruthy()
    const animFormatSelect = screen.getByTestId('export-format-select')
    expect(animFormatSelect.textContent).toContain('GIF')
    fireEvent.click(animFormatSelect)
    expect(await screen.findByText(/アニメーションSVG/)).toBeTruthy()
    expect(screen.getByText(/連番PNG ZIP/)).toBeTruthy()
  }, 15_000)
})

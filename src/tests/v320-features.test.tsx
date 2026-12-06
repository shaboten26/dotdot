import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import {
  APP_VERSION,
  createImportedProject,
  db,
  loadProjectFull,
  resetAllAppData,
} from '../db/database'
import { MAX_CANVAS_SIZE, createPixelBuffer } from '../engine/pixelBuffer'
import { normalizeProjectPalette } from '../engine/indexedPalette'
import { compositeLayers } from '../engine/compositor'
import {
  encodeAsepriteBytes,
  parseAsepriteBytes,
} from '../engine/aseprite'
import {
  DOTDOT_MAGIC_TEXT,
  exportDotdotFileFromDb,
  importDotdotFileBytes,
  inspectDotdotFileBytes,
  isDotdotFileBytes,
} from '../engine/dotdotFile'
import { encodeLayersToPsdBytes } from '../engine/psdExport'
import { encodeFramesToApngBytes } from '../engine/apngEncoder'
import {
  UnsupportedVideoCodecError,
  encodeFramesToMp4Blob,
  encodeFramesToWebmBlob,
} from '../engine/videoExport'
import { detectArtworkFileKind } from '../components/common/UnifiedImportModal'
import type { LayerRuntime } from '../types'

describe('v3.2.0 Full Feature Verification (main)', () => {
  beforeEach(async () => {
    await resetAllAppData(db)
    window.history.pushState({}, '', '/')
  })

  it('1. Supports up to 512x512 canvas size across MAX_CANVAS_SIZE, creation, persistence, and .dotdot round-trip', async () => {
    expect(APP_VERSION).toBe('3.2.5')
    expect(MAX_CANVAS_SIZE).toBe(512)

    const pal = normalizeProjectPalette({
      name: '512 Palette',
      colors: ['#112233', '#FF5577'],
    })
    const buf512 = createPixelBuffer(512, 512)
    buf512[0] = 0
    buf512[512 * 512 - 1] = 1

    const created = await createImportedProject(
      {
        name: 'Big 512 Canvas',
        width: 512,
        height: 512,
        layers: [
          {
            id: 'layer-512',
            name: 'Base 512',
            visible: true,
            opacity: 100,
            blendMode: 'normal',
            clipping: false,
            offsetX: 0,
            offsetY: 0,
            dataWidth: 512,
            dataHeight: 512,
            data: buf512,
          },
        ],
        palette: pal,
      },
      db
    )

    expect(created.width).toBe(512)
    expect(created.height).toBe(512)

    const dotBytes = await exportDotdotFileFromDb(created.id, db)
    expect(isDotdotFileBytes(dotBytes)).toBe(true)
    expect(
      new TextDecoder().decode(dotBytes.subarray(0, 8))
    ).toBe(DOTDOT_MAGIC_TEXT)
    expect(detectArtworkFileKind('big.dotdot', dotBytes)).toBe('dotdot')

    const info = inspectDotdotFileBytes(dotBytes)
    expect(info.width).toBe(512)
    expect(info.height).toBe(512)
    expect(info.fitsCanvasLimit).toBe(true)

    const imported = await importDotdotFileBytes(dotBytes, 'Restored 512', db)
    expect(imported.name).toBe('Restored 512')
    expect(imported.width).toBe(512)
    expect(imported.height).toBe(512)

    const loaded = await loadProjectFull(imported.id, db)
    expect(loaded?.layers[0]?.data[0]).toBe(0)
    expect(loaded?.layers[0]?.data[512 * 512 - 1]).toBe(1)
  })

  it('2. Gallery removes header tutorial button, makes "新しく描く" full-width above Sort/Size, and renders dark spotlight cutout during tutorial', async () => {
    render(<App />)

    const newBtn = await screen.findByTestId('new-artwork-btn')
    expect(newBtn.className).toContain('w-full')

    // No persistent tutorial button in Gallery header
    expect(screen.queryByTestId('gallery-open-tutorial-btn')).toBeNull()

    // Spotlight dark cutout overlay is rendered while tutorial is active
    const backdrop = await screen.findByTestId('tutorial-spotlight-backdrop')
    expect(backdrop).toBeTruthy()
    await waitFor(() => expect(backdrop.querySelector('svg path')).toBeTruthy())
  })

  it('3. Layer Groups composite recursively with group opacity/visibility AND export valid Photoshop .psd with lsdk group dividers & luni UTF-16 names', () => {
    const pal = normalizeProjectPalette({
      name: 'Group Pal',
      colors: ['#FF0000', '#00FF00'],
    })

    const childA: LayerRuntime = {
      id: 'layer-a',
      name: 'Red Child',
      kind: 'layer',
      parentId: 'group-1',
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 4,
      dataHeight: 4,
      data: createPixelBuffer(4, 4),
    }
    childA.data[0] = 0 // #FF0000 at (0,0)

    const groupHeader: LayerRuntime = {
      id: 'group-1',
      name: 'キャラフォルダ',
      kind: 'group',
      parentId: null,
      collapsed: false,
      visible: true,
      opacity: 50, // 50% group opacity!
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 1,
      dataHeight: 1,
      data: createPixelBuffer(1, 1),
    }

    const compVisible = compositeLayers([childA, groupHeader], 4, 4, {
      palette: pal,
    })
    expect(compVisible[0]).toBe(255)
    expect(compVisible[1]).toBe(0)
    expect(compVisible[2]).toBe(0)
    // 50% group opacity -> alpha ~ 128
    expect(compVisible[3]).toBeGreaterThanOrEqual(127)
    expect(compVisible[3]).toBeLessThanOrEqual(128)

    // Hiding the parent group hides all child layers automatically
    const compHidden = compositeLayers(
      [childA, { ...groupHeader, visible: false }],
      4,
      4,
      { palette: pal }
    )
    expect(compHidden[3]).toBe(0)

    // Export to Photoshop PSD (.psd)
    const psdBytes = encodeLayersToPsdBytes({
      width: 4,
      height: 4,
      layers: [childA, groupHeader],
      palette: pal,
      scale: 2,
    })

    // Verify 8BPS magic header, version 1, 4 channels, 8x8 scaled dimensions
    expect(new TextDecoder('ascii').decode(psdBytes.subarray(0, 4))).toBe('8BPS')
    const view = new DataView(psdBytes.buffer, psdBytes.byteOffset, psdBytes.byteLength)
    expect(view.getUint16(4, false)).toBe(1) // PSD v1
    expect(view.getUint16(12, false)).toBe(4) // 4 channels (RGBA)
    expect(view.getUint32(14, false)).toBe(8) // height = 4 * 2
    expect(view.getUint32(18, false)).toBe(8) // width = 4 * 2

    // Contains Photoshop standard `lsct` section divider (depths 0..4) and `luni` Unicode layer block signatures
    const asciiDump = new TextDecoder('latin1').decode(psdBytes)
    expect(asciiDump).toContain('8BIMlsct')
    expect(asciiDump).toContain('8BIMluni')
    expect(asciiDump).toContain('</Layer group>')
  })

  it('4. Aseprite (.ase / .aseprite) round-trips Layer Groups (0x2004 type=1, childLevel) and Animation Tags (0x2018 + 0x2020 color)', () => {
    const pal = normalizeProjectPalette({
      name: 'Ase Pal',
      colors: ['#224488', '#EEAA22'],
    })
    const cel1 = createPixelBuffer(8, 8)
    cel1[0] = 0
    const cel2 = createPixelBuffer(8, 8)
    cel2[1] = 1

    const aseOut = encodeAsepriteBytes({
      width: 8,
      height: 8,
      palette: pal,
      layerMetas: [
        {
          id: 'l-bg',
          name: 'BG',
          kind: 'layer',
          parentId: null,
          visible: true,
          opacity: 100,
          blendMode: 'normal',
          clipping: false,
        },
        {
          id: 'l-hero',
          name: 'Hero Arm',
          kind: 'layer',
          parentId: 'g-hero',
          visible: true,
          opacity: 90,
          blendMode: 'multiply',
          clipping: false,
        },
        {
          id: 'g-hero',
          name: 'Hero Group',
          kind: 'group',
          parentId: null,
          collapsed: true,
          visible: true,
          opacity: 80,
          blendMode: 'normal',
          clipping: false,
        },
      ],
      frames: [
        { id: 'f1', durationMs: 100 },
        { id: 'f2', durationMs: 120 },
        { id: 'f3', durationMs: 140 },
      ],
      cels: {
        'l-bg:f1': { kind: 'cel', celId: 'c1' },
        'l-bg:f2': { kind: 'cel', celId: 'c1' },
        'l-bg:f3': { kind: 'cel', celId: 'c1' },
        'l-hero:f1': { kind: 'cel', celId: 'c2' },
        'l-hero:f2': { kind: 'cel', celId: 'c2' },
        'l-hero:f3': { kind: 'empty' },
      },
      celBuffers: {
        c1: {
          id: 'c1',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 8,
          dataHeight: 8,
          data: cel1,
        },
        c2: {
          id: 'c2',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 8,
          dataHeight: 8,
          data: cel2,
        },
      },
      tags: [
        {
          id: 't-idle',
          name: 'Idle',
          fromFrame: 0,
          toFrame: 1,
          direction: 'forward',
          color: '#E65A5A',
        },
        {
          id: 't-jump',
          name: 'Jump',
          fromFrame: 1,
          toFrame: 2,
          direction: 'pingpong',
          color: '#4B7BEC',
        },
      ],
    })

    const parsed = parseAsepriteBytes(aseOut.bytes)
    expect(parsed.groupCount).toBe(1)
    expect(parsed.layerCount).toBe(3) // BG + Hero Arm + Hero Group
    const groupNode = parsed.layers.find((l) => l.kind === 'group')
    expect(groupNode?.name).toBe('Hero Group')
    expect(groupNode?.collapsed).toBe(true)
    const childNode = parsed.layers.find((l) => l.name === 'Hero Arm')
    expect(childNode?.parentId).toBe(groupNode?.id)

    expect(parsed.tags.length).toBe(2)
    expect(parsed.tags[0]).toMatchObject({
      name: 'Idle',
      fromFrame: 0,
      toFrame: 1,
      direction: 'forward',
      color: '#E65A5A',
    })
    expect(parsed.tags[1]).toMatchObject({
      name: 'Jump',
      fromFrame: 1,
      toFrame: 2,
      direction: 'pingpong',
      color: '#4B7BEC',
    })
  })

  it('5. Encodes valid APNG (.png), WebM (.webm), and MP4 (.mp4) animation files', async () => {
    const readBlobUint8 = async (blob: Blob): Promise<Uint8Array> => {
      if (typeof blob.arrayBuffer === 'function') {
        return new Uint8Array(await blob.arrayBuffer())
      }
      return new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) {
            resolve(new Uint8Array(reader.result))
          } else {
            reject(new Error('Failed to read blob'))
          }
        }
        reader.onerror = () => reject(reader.error ?? new Error('Read error'))
        reader.readAsArrayBuffer(blob)
      })
    }

    const f1 = new Uint8ClampedArray(5 * 5 * 4)
    f1[0] = 255
    f1[3] = 255
    const f2 = new Uint8ClampedArray(5 * 5 * 4)
    f2[4] = 128
    f2[5] = 220
    f2[7] = 255

    // 5a. APNG
    const apng = encodeFramesToApngBytes({
      frames1x: [
        { rgba: f1, durationMs: 90 },
        { rgba: f2, durationMs: 150 },
      ],
      width1x: 5,
      height1x: 5,
      scale: 2,
      loop: true,
    })
    expect(apng.outWidth).toBe(10)
    expect(apng.outHeight).toBe(10)
    // PNG signature + acTL + fcTL + IDAT + fdAT + IEND
    expect(Array.from(apng.bytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
    const apngLatin = new TextDecoder('latin1').decode(apng.bytes)
    expect(apngLatin).toContain('acTL')
    expect(apngLatin).toContain('fcTL')
    expect(apngLatin).toContain('IDAT')
    expect(apngLatin).toContain('fdAT')
    expect(apngLatin).toContain('IEND')

    // 5b. WebM: in jsdom without real MediaRecorder, throws honest UnsupportedVideoCodecError instead of fake invalid WebM bytes
    await expect(
      encodeFramesToWebmBlob({
        frames1x: [
          { rgba: f1, durationMs: 80 },
          { rgba: f2, durationMs: 80 },
        ],
        width1x: 5,
        height1x: 5,
        scale: 1,
      })
    ).rejects.toBeInstanceOf(UnsupportedVideoCodecError)

    // 5c. MP4: explicit Motion-PNG fallback (`allowMotionPngFallback: true`) pads odd 5x5 -> even 6x6 and produces valid ISO-BMFF `ftyp`, `mdat`, `moov`
    const mp4Res = await encodeFramesToMp4Blob({
      frames1x: [
        { rgba: f1, durationMs: 80 },
        { rgba: f2, durationMs: 80 },
      ],
      width1x: 5,
      height1x: 5,
      scale: 1,
      allowMotionPngFallback: true,
    })
    expect(mp4Res.mimeType).toBe('video/mp4')
    expect(mp4Res.outWidth).toBe(6)
    expect(mp4Res.outHeight).toBe(6)
    const mp4Bytes = await readBlobUint8(mp4Res.blob)
    const mp4Latin = new TextDecoder('latin1').decode(mp4Bytes)
    expect(mp4Latin).toContain('ftyp')
    expect(mp4Latin).toContain('moov')
    expect(mp4Latin).toContain('mdat')
  })

  it('6. Timeline hides Animation Tags by default and toggles + edits them from Timeline Settings modal, plus Layer Group UI works in Editor', async () => {
    await db.settings.update('app-settings', { tutorialCompleted: true })
    render(<App />)

    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(await screen.findByTestId('confirm-create-artwork-btn'))

    // Switch to Layers workspace (1 frame) and add a Layer Group
    fireEvent.click(await screen.findByTestId('workspace-tab-layers'))
    const addGroupBtn = await screen.findByTestId('add-layer-group-btn')
    fireEvent.click(addGroupBtn)
    expect(document.querySelector('[data-layer-kind="group"]')).toBeTruthy()

    // Add 2nd frame to switch to Timeline mode
    fireEvent.click(screen.getByTestId('add-first-frame-btn'))
    await screen.findByTestId('timeline-workspace-panel')

    // Animation tags bar is NOT constantly shown by default
    expect(screen.queryByTestId('timeline-animation-tags-bar')).toBeNull()

    // Open Timeline Settings -> add an Animation Tag -> tag bar automatically turns ON
    fireEvent.click(screen.getByTestId('timeline-settings-btn'))
    const addTagBtn = await screen.findByTestId('add-animation-tag-btn')
    fireEvent.click(addTagBtn)
    fireEvent.click(screen.getByTestId('close-animation-settings-btn'))

    const tagsBar = await screen.findByTestId('timeline-animation-tags-bar')
    expect(tagsBar.textContent).toContain('Tag 1')
  })
})

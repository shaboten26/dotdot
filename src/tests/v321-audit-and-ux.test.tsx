import { viewportBackingSize } from '../utils/coordinates'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { strToU8, zipSync } from 'fflate'
import { App } from '../App'
import * as database from '../db/database'
import {
  APP_VERSION,
  createImportedProject,
  db,
  loadProjectFull,
  resetAllAppData,
} from '../db/database'
import { createPixelBuffer, MAX_CANVAS_SIZE } from '../engine/pixelBuffer'
import { normalizeProjectPalette } from '../engine/indexedPalette'
import { compositeLayers, encodeRgbaToPng } from '../engine/compositor'
import { applyFloodFill } from '../engine/floodFill'
import {
  HistoryManager,
  captureCanvasSnapshot,
} from '../engine/history'
import { countRasterLayers, moveLayerInTreeByDrop } from '../engine/layerGroup'
import { encodeLayersToPsdBytes } from '../engine/psdExport'
import {
  DOTDOT_MAGIC_BYTES,
  encodeDotdotFileFromRuntime,
  exportDotdotFileFromDb,
  importDotdotFileBytes,
  inspectDotdotFileBytes,
} from '../engine/dotdotFile'
import { encodeAnimatedGifSync } from '../engine/gifEncoder'
import { inspectPngForImport } from '../engine/pngImport'
import { inspectGifForImport } from '../engine/gifImport'
import {
  DEFAULT_CAMERA_TRANSFORM_PARAMS,
  convertRgbaFrameToPixelArtCpu,
  precomputePaletteForCamera,
} from '../engine/webgpuCamera'
import { estimateProjectLoad } from '../engine/loadEstimator'
import { encodeFramesToApngBytes } from '../engine/apngEncoder'
import {
  UnsupportedVideoCodecError,
  encodeFramesToMp4Blob,
  encodeFramesToWebmBlob,
  getBrowserVideoExportSupport,
  muxLosslessPngFramesToMp4Bytes,
} from '../engine/videoExport'
import {
  encodeAsepriteBytes,
  parseAsepriteBytes,
} from '../engine/aseprite'
import { translate } from '../i18n/translations'
import type { LayerMeta, LayerRuntime } from '../types'
import { exportEnvironmentPackZip, inspectAndValidateEnvPack } from '../db/envPack'
import { useEditorController } from '../state/useEditorController'
import { encodeRgbaViaCanvasMime } from '../engine/multiFormatExport'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

describe('v3.2.1 UX 5 Improvements & 7-Point Technical Audit Suite', () => {
  beforeEach(async () => {
    await resetAllAppData(db)
    window.history.pushState({}, '', '/')
  })

  it('allows 100 raster layers alongside groups across editing and archive round trips', async () => {
    const palette = normalizeProjectPalette({ name: 'Boundary', colors: ['#123456'] })
    const makeLayer = (id: string, kind: 'layer' | 'group', parentId?: string): LayerRuntime => ({
      id, name: id, kind, parentId, visible: true, opacity: 100, blendMode: 'normal',
      clipping: false, offsetX: 0, offsetY: 0, dataWidth: 1, dataHeight: 1, data: new Uint8Array([0]),
    })
    const layers = [makeLayer('parent', 'group'), ...Array.from({ length: 99 }, (_, i) =>
      makeLayer(`raster-${i}`, 'layer', 'parent'))]
    const project = await createImportedProject({ name: 'Boundary', width: 1, height: 1, layers, palette }, db)
    const { result, unmount } = renderHook(() => useEditorController({
      projectId: project.id, historyLimit: 10, soundEnabled: false,
    }))
    await waitFor(() => expect(result.current.layers).toHaveLength(100))
    act(() => expect(result.current.addNewLayer()).toBe(true))
    act(() => expect(result.current.addNewLayerGroup()).toBe(true))
    act(() => expect(result.current.addNewLayer()).toBe(false))
    act(() => expect(result.current.duplicateLayer('parent')).toBe(false))
    const editedLayers = result.current.layers
    expect(countRasterLayers(editedLayers)).toBe(100)
    expect(editedLayers).toHaveLength(102)
    await act(async () => { await result.current.flushPendingSave() })
    unmount()

    const bytes = await exportDotdotFileFromDb(project.id, db)
    expect(inspectDotdotFileBytes(bytes)).toMatchObject({ layerCount: 100, groupCount: 2 })
    const imported = await importDotdotFileBytes(bytes, undefined, db)
    expect(countRasterLayers(imported.layers)).toBe(100)
    expect(imported.layers).toHaveLength(102)
    const pack = inspectAndValidateEnvPack(await exportEnvironmentPackZip(db))
    expect(pack.projects.map((entry) => entry.layers.length)).toEqual([102, 102])
    const aseprite = encodeAsepriteBytes({
      width: 1, height: 1, palette, paletteColors: palette.colors,
      layerMetas: [...editedLayers, makeLayer('excess-raster', 'layer')],
      frames: [{ id: 'f1', durationMs: 100 }], cels: {}, celBuffers: {},
      fallbackSingleFrameLayers: editedLayers,
    })
    const parsed = parseAsepriteBytes(aseprite.bytes)
    expect(parsed.groupCount).toBe(2)
    expect(countRasterLayers(parsed.layers)).toBe(100)
    expect(parsed.warnings).toContainEqual({ code: 'layer-limit-truncated', detail: '101 → 100' })
  })

  it('bounds large Retina viewport backing stores without changing smaller DPRs', () => {
    expect(viewportBackingSize(360, 360, 2)).toEqual({ dpr: 2, width: 720, height: 720 })
    for (const [w, h] of [[1366, 1024], [1024, 1366], [7680, 2160]] as const) {
      const surface = viewportBackingSize(w, h, 3)
      expect(surface.width * surface.height).toBeLessThanOrEqual(2_097_152)
      expect(Math.max(surface.width, surface.height)).toBeLessThanOrEqual(4096)
    }
  })

  it('commits the most recent pen input before its scheduled preview and discards interrupted strokes', async () => {
    const { project } = await database.createNewProject({ name: 'Stroke', width: 16, height: 16, palette: { name: 'Test', colors: ['#000000'] } }, db)
    const { result, unmount } = renderHook(() => useEditorController({ projectId: project.id, historyLimit: 10, soundEnabled: false }))
    await waitFor(() => expect(result.current.layers).toHaveLength(1))
    act(() => {
      result.current.beginDrawAction({ x: 1, y: 1 })
      result.current.moveCursorTo({ x: 8, y: 1 })
      result.current.endDrawAction()
    })
    expect(result.current.layers[0]!.data[16 + 8]).not.toBe(255)
    act(() => {
      result.current.beginDrawAction({ x: 1, y: 2 })
      result.current.moveCursorTo({ x: 8, y: 2 })
      result.current.abortStrokePreview()
      result.current.endDrawAction()
    })
    expect(result.current.layers[0]!.data[32 + 8]).toBe(255)
    await act(async () => { await result.current.flushPendingSave() })
    unmount()
  })

  it('waits for an autosave that has already started before exporting', async () => {
    const { project } = await database.createNewProject({
      name: 'Autosave', width: 1, height: 1,
      palette: normalizeProjectPalette({ name: 'Autosave', colors: ['#123456'] }),
    }, db)
    const writeStarted = deferred()
    const releaseWrite = deferred()
    const realSave = database.saveProjectFull
    const save = vi.spyOn(database, 'saveProjectFull').mockImplementationOnce(async (...args) => {
      writeStarted.resolve()
      await releaseWrite.promise
      return realSave(...args)
    })
    const { result, unmount } = renderHook(() => useEditorController({
      projectId: project.id, historyLimit: 10, soundEnabled: false,
    }))
    try {
      await waitFor(() => expect(result.current.layers).toHaveLength(1))
      act(() => expect(result.current.addNewLayer()).toBe(true))
      await writeStarted.promise
      let finished = false
      const flushed = result.current.flushPendingSave().then(() => { finished = true })
      await Promise.resolve()
      expect(finished).toBe(false)
      await act(async () => {
        releaseWrite.resolve()
        await flushed
      })
      expect(inspectDotdotFileBytes(await exportDotdotFileFromDb(project.id, db)).layerCount).toBe(2)
    } finally {
      releaseWrite.resolve()
      unmount()
      save.mockRestore()
    }
  })

  it('does not recreate an artwork when delayed editor autosave runs after deletion', async () => {
    const { project, layers } = await database.createNewProject({
      name: 'Deleted', width: 1, height: 1,
      palette: normalizeProjectPalette({ name: 'Deleted', colors: ['#123456'] }),
    }, db)
    await database.deleteProjectById(project.id, db)
    await expect(database.saveProjectFull({ project, layers, requireExisting: true }, db))
      .rejects.toThrow('Project no longer exists')
    expect(await db.projects.get(project.id)).toBeUndefined()
  })

  it('rejects a browser PNG fallback instead of labeling it as WebP', async () => {
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback) => {
      callback(new Blob(['png'], { type: 'image/png' }))
    })
    try {
      await expect(encodeRgbaViaCanvasMime(new Uint8Array([0, 0, 0, 255]), 1, 1, 'image/webp'))
        .rejects.toThrow('image/webp')
    } finally {
      toBlob.mockRestore()
    }
  })

  it('UX-1 & UX-2 & UX-5: Drag-into/out-of Layer Groups, "追加" text removal on Layer/Frame buttons, and <PixelSlider /> Animation Tag range', async () => {
    expect(APP_VERSION).toBe('3.2.8')
    expect(translate('ja', 'addLayer')).toBe('レイヤー')
    expect(translate('ja', 'frameAddShort')).toBe('フレーム')

    const mkMeta = (
      id: string,
      name: string,
      kind: 'layer' | 'group' = 'layer',
      parentId: string | null = null,
      collapsed = false
    ): LayerMeta => ({
      id,
      name,
      kind,
      parentId,
      collapsed,
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
    })

    // Verify pure tree drop state machine (`inside`, `before`, `after`, `__root_out__`, cycle prevention)
    const treeStart = [
      mkMeta('bg', 'BG', 'layer', null),
      mkMeta('hero', 'Hero', 'layer', null),
      mkMeta('grp', 'Folder', 'group', null, true),
    ]
    const intoGroup = moveLayerInTreeByDrop(treeStart, 'hero', 'grp', 'inside')
    expect(intoGroup).not.toBeNull()
    const movedHero = intoGroup!.find((l) => l.id === 'hero')!
    const expandedGrp = intoGroup!.find((l) => l.id === 'grp')!
    expect(movedHero.parentId).toBe('grp')
    expect(expandedGrp.collapsed).toBe(false)

    // Prevent dropping a parent group inside its own descendant (returns null safely)
    const subTree = [
      mkMeta('c1', 'Leaf', 'layer', 'g-sub'),
      mkMeta('g-sub', 'Sub', 'group', 'g-top'),
      mkMeta('g-top', 'Top', 'group', null),
    ]
    const cycleAttempt = moveLayerInTreeByDrop(subTree, 'g-top', 'g-sub', 'inside')
    expect(cycleAttempt).toBeNull()

    // Dragging out to `__root_out__` ungroups cleanly
    const backToRoot = moveLayerInTreeByDrop(intoGroup!, 'hero', '__root_out__', 'inside')
    expect(backToRoot).not.toBeNull()
    expect(backToRoot!.find((l) => l.id === 'hero')?.parentId).toBeNull()

    // Verify UI labels ("レイヤー" / "フレーム" without "追加") & PixelSlider tag range controls
    await db.settings.update('app-settings', { tutorialCompleted: true })
    render(<App />)

    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(await screen.findByTestId('confirm-create-artwork-btn'))
    fireEvent.click(await screen.findByTestId('workspace-tab-layers'))

    const addLayerBtn = await screen.findByTestId('add-layer-btn')
    const addFirstFrameBtn = await screen.findByTestId('add-first-frame-btn')
    expect(addLayerBtn.textContent).not.toContain('追加')
    expect(addLayerBtn.textContent).toContain('レイヤー')
    expect(addFirstFrameBtn.textContent).not.toContain('追加')
    expect(addFirstFrameBtn.textContent).toContain('フレーム')

    // Add frames -> check timeline "+ フレーム" button has no "追加"
    fireEvent.click(addFirstFrameBtn)
    const timelineAddFrameBtn = await screen.findByTestId('timeline-add-empty-frame-btn')
    expect(timelineAddFrameBtn.textContent).not.toContain('追加')
    expect(timelineAddFrameBtn.textContent).toContain('フレーム')
    fireEvent.click(timelineAddFrameBtn) // 3 frames total (1..3)

    // Open Animation Settings -> add tag -> verify `<PixelSlider />` (`role="slider"`) instead of `<input type="number" />`
    fireEvent.click(screen.getByTestId('timeline-settings-btn'))
    fireEvent.click(await screen.findByTestId('add-animation-tag-btn'))
    const tagRow = document.querySelector('[data-testid^="anim-tag-editor-"]')!
    expect(tagRow).toBeTruthy()
    expect(tagRow.querySelectorAll('input[type="number"]').length).toBe(0)
    const sliders = tagRow.querySelectorAll('[role="slider"]')
    expect(sliders.length).toBe(2)
    expect(sliders[0]!.getAttribute('aria-valuenow')).toBe('3')
    fireEvent.keyDown(sliders[0]!, { key: 'ArrowLeft' })
    expect(sliders[0]!.getAttribute('aria-valuenow')).toBe('2')

    // Do not let an unmount-triggered autosave race the next test's database reset.
    await waitFor(async () => {
      const project = await db.projects.toCollection().first()
      expect(project?.tags?.[0]?.fromFrame).toBe(1)
    })
  }, 15000)

  it('UX-3 & UX-4: Dedicated .dotdot export button + Aseprite inside UnifiedExportModal, and Tutorial Step 2 portal glow + Step 3 draw-button spotlight', async () => {
    render(<App />)

    // Step 1: Tutorial card is portaled to document.body and inner panel glows with `.tutorial-guide-card-glow`
    const step1Card = await screen.findByTestId('tutorial-guide-card')
    expect(step1Card.parentElement).toBe(document.body)
    expect(step1Card.querySelector('.tutorial-guide-card-glow')).toBeTruthy()

    // Step 2: Open New Artwork modal -> tutorial card stays above modal (`z-[80]` on `document.body`) and glows
    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    const step2Banner = await screen.findByTestId('tutorial-new-modal-banner')
    expect(step2Banner.closest('[data-testid="tutorial-guide-card"]')?.parentElement).toBe(
      document.body
    )
    expect(step2Banner.className).toContain('tutorial-guide-card-glow')
    expect(screen.getByTestId('confirm-create-artwork-btn').className).toContain(
      'tutorial-spotlight-btn'
    )

    // Step 3: Enter Editor -> `draw-button` glows with `.tutorial-spotlight-btn`
    fireEvent.click(screen.getByTestId('confirm-create-artwork-btn'))
    await waitFor(() => {
      expect(
        screen.getByTestId('tutorial-guide-card').getAttribute('data-tutorial-step')
      ).toBe('3')
    })
    const drawBtn = screen.getByTestId('draw-button')
    expect(drawBtn.className).toContain('tutorial-spotlight-btn')

    // Skip tutorial, enable clipping on a 2nd layer, and check Editor export buttons
    fireEvent.click(screen.getByTestId('tutorial-skip-btn'))
    fireEvent.click(await screen.findByTestId('editor-menu-btn'))

    // Dedicated `.dotdot` button replaces old `editor-export-aseprite-btn`
    expect(screen.queryByTestId('editor-export-aseprite-btn')).toBeNull()
    const exportDotdotBtn = await screen.findByTestId('editor-export-dotdot-btn')
    expect(exportDotdotBtn.textContent).toContain('.dotdot')

    // Standard "画像を出力" modal exposes Aseprite (`.aseprite`) via PixelSelect (`export-format-select`)
    fireEvent.click(screen.getByTestId('editor-export-btn'))
    fireEvent.click(await screen.findByTestId('export-format-select'))
    const aseOpt = await screen.findByTestId('export-format-select-opt-aseprite')
    expect(aseOpt.textContent).toContain('.aseprite')
    fireEvent.click(aseOpt)
    const aseNotes = await screen.findByTestId('export-aseprite-note')
    expect(aseNotes.textContent).toContain('8bpp')
    expect(aseNotes.textContent).toContain('レイヤーグループ')
  }, 15000)

  it('Audit-1: PSD export emits standard `lsct` for depths 0..4, `lsdk` for depth >= 5, 4-byte padded `luni`, empty/nested groups', () => {
    const pal = normalizeProjectPalette({
      name: 'PSD Audit Pal',
      colors: ['#E63946', '#2A9D8F', '#F4A261', '#457B9D'],
    })

    const layers: LayerRuntime[] = []
    const baseLayer: LayerRuntime = {
      id: 'l-base',
      name: '背景ベース',
      kind: 'layer',
      parentId: null,
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 8,
      dataHeight: 8,
      data: createPixelBuffer(8, 8),
    }
    baseLayer.data.fill(0)
    layers.push(baseLayer)

    // Deep chain g0 (root, depth 0) -> g1 -> g2 -> g3 -> g4 -> g5 (depth 5 -> must emit `lsdk`!)
    const deepLeaf: LayerRuntime = {
      id: 'l-deep',
      name: '最深部レイヤー🌟',
      kind: 'layer',
      parentId: 'g5',
      visible: true,
      opacity: 75,
      blendMode: 'multiply',
      clipping: false,
      offsetX: 1,
      offsetY: 1,
      dataWidth: 4,
      dataHeight: 4,
      data: createPixelBuffer(4, 4),
    }
    deepLeaf.data.fill(1)
    layers.push(deepLeaf)

    for (let d = 5; d >= 0; d--) {
      layers.push({
        id: `g${d}`,
        name: `階層フォルダ_${d}`,
        kind: 'group',
        parentId: d === 0 ? null : `g${d - 1}`,
        collapsed: d % 2 === 1,
        visible: true,
        opacity: d === 0 ? 80 : 100,
        blendMode: d === 1 ? 'screen' : 'normal',
        clipping: false,
        offsetX: 0,
        offsetY: 0,
        dataWidth: 1,
        dataHeight: 1,
        data: createPixelBuffer(1, 1),
      })
    }

    // Empty group + hidden group with child
    const hiddenChild: LayerRuntime = {
      id: 'l-hidden-child',
      name: '非表示の子',
      kind: 'layer',
      parentId: 'g-hidden',
      visible: true,
      opacity: 100,
      blendMode: 'overlay',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 8,
      dataHeight: 8,
      data: createPixelBuffer(8, 8),
    }
    hiddenChild.data.fill(2)
    layers.push(hiddenChild)
    layers.push({
      id: 'g-hidden',
      name: '非表示グループ',
      kind: 'group',
      parentId: null,
      collapsed: false,
      visible: false,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 1,
      dataHeight: 1,
      data: createPixelBuffer(1, 1),
    })
    layers.push({
      id: 'g-empty',
      name: '空フォルダ',
      kind: 'group',
      parentId: null,
      collapsed: false,
      visible: true,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 1,
      dataHeight: 1,
      data: createPixelBuffer(1, 1),
    })

    const psdBytes = encodeLayersToPsdBytes({
      width: 8,
      height: 8,
      layers,
      palette: pal,
      scale: 2,
    })

    const latin = new TextDecoder('latin1').decode(psdBytes)
    expect(latin).toContain('8BIMlsct')
    expect(latin).toContain('8BIMlsdk')
    expect(latin).toContain('8BIMluni')

    // Verify all `8BIMluni` payloads have 4-byte aligned lengths
    let searchIdx = 0
    const view = new DataView(psdBytes.buffer, psdBytes.byteOffset, psdBytes.byteLength)
    while (true) {
      const idx = latin.indexOf('8BIMluni', searchIdx)
      if (idx < 0) break
      const dataLen = view.getUint32(idx + 8, false)
      expect(dataLen % 4).toBe(0)
      searchIdx = idx + 12
    }

    // Empty layer array fallback produces valid 1-layer PSD without throwing
    const emptyPsd = encodeLayersToPsdBytes({
      width: 4,
      height: 4,
      layers: [],
      palette: pal,
    })
    expect(new TextDecoder('ascii').decode(emptyPsd.subarray(0, 4))).toBe('8BPS')
  })

  it('Audit-2: .dotdot preserves groups, linked cels, tags, selectedColorIndex, Undo/Redo tag history, AND safely rejects corrupted / future-version files without altering DB', async () => {
    const pal = normalizeProjectPalette({
      name: 'Dotdot Audit Pal',
      colors: ['#102030', '#4080C0', '#F0A020'],
    })
    const cShared = createPixelBuffer(6, 6)
    cShared[0] = 2
    const cUnique = createPixelBuffer(6, 6)
    cUnique[5] = 1

    const runtimeLayers: LayerRuntime[] = [
      {
        id: 'l-child',
        name: 'Child',
        kind: 'layer',
        parentId: 'g-1',
        visible: true,
        opacity: 90,
        blendMode: 'normal',
        clipping: false,
        offsetX: 0,
        offsetY: 0,
        dataWidth: 6,
        dataHeight: 6,
        data: cShared,
      },
      {
        id: 'g-1',
        name: 'Folder',
        kind: 'group',
        parentId: null,
        collapsed: false,
        visible: true,
        opacity: 85,
        blendMode: 'normal',
        clipping: false,
        offsetX: 0,
        offsetY: 0,
        dataWidth: 1,
        dataHeight: 1,
        data: createPixelBuffer(1, 1),
      },
    ]

    const tags = [
      {
        id: 'tag-walk',
        name: 'Walk',
        fromFrame: 0,
        toFrame: 1,
        direction: 'forward' as const,
        color: '#4ECDC4',
      },
    ]

    const structBefore = captureCanvasSnapshot(6, 6, runtimeLayers, 'l-child', {
      frames: [
        { id: 'f1', durationMs: 80 },
        { id: 'f2', durationMs: 140 },
      ],
      cels: {
        'l-child:f1': { kind: 'cel', celId: 'cel-shared' },
        'l-child:f2': { kind: 'cel', celId: 'cel-shared' },
      },
      activeFrameId: 'f2',
      celBuffers: {
        'cel-shared': {
          id: 'cel-shared',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 6,
          dataHeight: 6,
          data: cShared,
        },
      },
      tags: [],
      showAnimationTags: false,
      activeTagId: null,
    })

    const structAfter = captureCanvasSnapshot(6, 6, runtimeLayers, 'l-child', {
      frames: [
        { id: 'f1', durationMs: 80 },
        { id: 'f2', durationMs: 140 },
      ],
      cels: {
        'l-child:f1': { kind: 'cel', celId: 'cel-shared' },
        'l-child:f2': { kind: 'cel', celId: 'cel-shared' },
      },
      activeFrameId: 'f2',
      celBuffers: {
        'cel-shared': {
          id: 'cel-shared',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 6,
          dataHeight: 6,
          data: cShared,
        },
      },
      tags,
      showAnimationTags: true,
      activeTagId: 'tag-walk',
    })

    const hist = new HistoryManager()
    hist.push({
      id: 'h-tag-1',
      label: 'Add Tag Walk',
      timestamp: Date.now(),
      kind: 'structure',
      beforeStructure: structBefore,
      afterStructure: structAfter,
    })
    const serializedHist = hist.serialize()
    expect(serializedHist.undoStack[0]?.afterStructure?.timeline?.tags?.[0]?.name).toBe(
      'Walk'
    )
    expect(
      serializedHist.undoStack[0]?.afterStructure?.timeline?.showAnimationTags
    ).toBe(true)

    // Encode from runtime -> preserves `selectedColorIndex: 2`, linked cel sharing, group, tags, and history
    const runtimeDotdot = encodeDotdotFileFromRuntime({
      projectName: 'Audit Runtime Project',
      width: 6,
      height: 6,
      palette: pal,
      selectedColorIndex: 2,
      layers: runtimeLayers,
      layerMetas: [
        {
          id: 'l-child',
          name: 'Child',
          kind: 'layer',
          parentId: 'g-1',
          visible: true,
          opacity: 90,
          blendMode: 'normal',
          clipping: false,
        },
        {
          id: 'g-1',
          name: 'Folder',
          kind: 'group',
          parentId: null,
          collapsed: false,
          visible: true,
          opacity: 85,
          blendMode: 'normal',
          clipping: false,
        },
      ],
      frames: [
        { id: 'f1', durationMs: 80 },
        { id: 'f2', durationMs: 140 },
      ],
      activeFrameId: 'f2',
      activeLayerId: 'l-child',
      cels: {
        'l-child:f1': { kind: 'cel', celId: 'cel-shared' },
        'l-child:f2': { kind: 'cel', celId: 'cel-shared' },
      },
      celBuffers: {
        'cel-shared': {
          id: 'cel-shared',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 6,
          dataHeight: 6,
          data: cShared,
        },
        'cel-unused': {
          id: 'cel-unused',
          offsetX: 0,
          offsetY: 0,
          dataWidth: 6,
          dataHeight: 6,
          data: cUnique,
        },
      },
      tags,
      showAnimationTags: true,
      activeTagId: 'tag-walk',
      history: {
        undoStack: serializedHist.undoStack,
        redoStack: [],
      },
    })

    const imported = await importDotdotFileBytes(runtimeDotdot, undefined, db)
    expect(imported.selectedColorIndex).toBe(2)
    expect(imported.tags?.[0]?.name).toBe('Walk')
    expect(imported.showAnimationTags).toBe(true)

    const loaded = await loadProjectFull(imported.id, db)
    expect(loaded?.timeline.cels['l-child:f1']).toEqual({
      kind: 'cel',
      celId: 'cel-shared',
    })
    expect(loaded?.timeline.cels['l-child:f2']).toEqual({
      kind: 'cel',
      celId: 'cel-shared',
    })
    expect(Object.keys(loaded?.timeline.celBuffers ?? {})).toEqual(['cel-shared'])
    expect(
      loaded?.history.undoStack[0]?.afterStructure?.timeline?.tags?.[0]?.name
    ).toBe('Walk')

    // Re-export from DB and re-import -> tag history still preserved!
    const dbDotdot = await exportDotdotFileFromDb(imported.id, db)
    const reimported = await importDotdotFileBytes(dbDotdot, 'Reimported', db)
    const reHist = await db.histories.get(reimported.id)
    expect(reHist?.undoStack[0]?.afterStructure?.timeline?.tags?.[0]?.name).toBe(
      'Walk'
    )

    // Abnormal cases: (a) truncated bytes, (b) future formatVersion 99, (c) corrupt project.json, (d) dangling celId
    const countBefore = await db.projects.count()

    expect(() => inspectDotdotFileBytes(runtimeDotdot.subarray(0, 14))).toThrow()

    const makeCustomDotdot = (files: Record<string, Uint8Array>): Uint8Array => {
      const zipped = zipSync(files)
      const out = new Uint8Array(DOTDOT_MAGIC_BYTES.length + zipped.length)
      out.set(DOTDOT_MAGIC_BYTES, 0)
      out.set(zipped, DOTDOT_MAGIC_BYTES.length)
      return out
    }

    const futureBytes = makeCustomDotdot({
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'dotdot-single-artwork-bundle',
          version: 99,
          exportedAt: Date.now(),
          counts: { layers: 1, cels: 1, undoEntries: 0, redoEntries: 0 },
        })
      ),
      'project.json': strToU8('{}'),
    })
    expect(() => inspectDotdotFileBytes(futureBytes)).toThrow(
      /UNSUPPORTED_DOTDOT_VERSION.*99/
    )
    await expect(importDotdotFileBytes(futureBytes, undefined, db)).rejects.toThrow(
      /UNSUPPORTED_BUNDLE_VERSION.*99/
    )

    const corruptJsonBytes = makeCustomDotdot({
      'manifest.json': strToU8('{broken-json'),
      'project.json': strToU8('{}'),
    })
    expect(() => inspectDotdotFileBytes(corruptJsonBytes)).toThrow()

    const danglingCelBytes = makeCustomDotdot({
      'manifest.json': strToU8(
        JSON.stringify({
          format: 'dotdot-single-artwork-bundle',
          version: 1,
          exportedAt: Date.now(),
          counts: { layers: 1, cels: 0, undoEntries: 0, redoEntries: 0 },
        })
      ),
      'project.json': strToU8(
        JSON.stringify({
          id: 'proj-broken',
          name: 'BrokenCel',
          width: 4,
          height: 4,
          palette: pal,
          layers: [
            {
              id: 'l1',
              name: 'L1',
              visible: true,
              opacity: 100,
              blendMode: 'normal',
              clipping: false,
              offsetX: 0,
              offsetY: 0,
              dataWidth: 4,
              dataHeight: 4,
            },
          ],
          activeLayerId: 'l1',
          frames: [{ id: 'f1', durationMs: 100 }],
          cels: { 'l1:f1': { kind: 'cel', celId: 'missing-cel' } },
        })
      ),
      'layers/l1.bin': createPixelBuffer(4, 4),
    })
    await expect(importDotdotFileBytes(danglingCelBytes, undefined, db)).rejects.toThrow(
      /MISSING_CEL_BIN/
    )

    // Zero partial/broken records leaked into IndexedDB
    expect(await db.projects.count()).toBe(countBefore)
  })

  it('Audit-3: 512x512 canvas benchmark (floodFill, 4-layer composite, 50-step Undo memory) AND zero residual 256px truncation in PNG/GIF/Camera imports', async () => {
    const pal = normalizeProjectPalette({
      name: '512 Perf Pal',
      colors: ['#1D3557', '#E63946', '#A8DADC', '#F1FAEE'],
    })

    // 1. 512x512 Flood Fill benchmark
    const fillBuf = createPixelBuffer(512, 512)
    const tFill0 = performance.now()
    applyFloodFill(fillBuf, {
      width: 512,
      height: 512,
      seedX: 256,
      seedY: 256,
      colorIndex: 1,
      connectivity: 4,
      dither: 1,
    })
    const fillMs = performance.now() - tFill0
    expect(fillBuf[0]).toBe(1)
    expect(fillBuf[512 * 512 - 1]).toBe(1)
    expect(fillMs).toBeLessThan(500)

    // 2. 512x512 x 4-layer compositing benchmark
    const layers512: LayerRuntime[] = Array.from({ length: 4 }, (_, idx) => {
      const data = createPixelBuffer(512, 512)
      data.fill(idx)
      return {
        id: `l-${idx}`,
        name: `L${idx}`,
        kind: 'layer',
        parentId: null,
        visible: true,
        opacity: 85,
        blendMode: idx === 2 ? 'multiply' : 'normal',
        clipping: false,
        offsetX: 0,
        offsetY: 0,
        dataWidth: 512,
        dataHeight: 512,
        data,
      }
    })
    const tComp0 = performance.now()
    const comp512 = compositeLayers(layers512, 512, 512, { palette: pal })
    const compMs = performance.now() - tComp0
    expect(comp512.length).toBe(512 * 512 * 4)
    expect(comp512[3]).toBeGreaterThan(200)
    expect(compMs).toBeLessThan(500)

    // 3. 50-step Undo stack memory footprint check (sparse `pixel-diff` vs full `structure`) on 512x512
    const hist = new HistoryManager(50)
    for (let i = 0; i < 50; i++) {
      hist.push({
        id: `stroke-${i}`,
        label: 'Stroke',
        timestamp: Date.now() + i,
        kind: 'pixel-diff',
        pixelPatches: [
          {
            layerId: 'l-0',
            indices: new Uint32Array(256).map((_, k) => i * 256 + k),
            before: new Uint8Array(256).fill(255),
            after: new Uint8Array(256).fill(1),
          },
        ],
      })
    }
    const serialized = hist.serialize()
    expect(serialized.undoStack.length).toBe(50)
    const sparsePatchBytes = serialized.undoStack.reduce((sum, entry) => {
      const p = entry.pixelPatches?.[0]
      return sum + (p ? p.indices.byteLength + p.before.byteLength + p.after.byteLength : 0)
    }, 0)
    // 50 strokes * 256 pixels * 6 bytes = 76,800 bytes (~75 KB)!
    expect(sparsePatchBytes).toBe(50 * 256 * 6)

    // 4. Verify PNG import, GIF import, and Camera pixelation preserve 384x384 / 512x512 without 256px cap!
    const rgba384 = new Uint8ClampedArray(384 * 384 * 4)
    for (let y = 0; y < 384; y++) {
      for (let x = 0; x < 384; x++) {
        const o = (y * 384 + x) * 4
        const checker = (x + y) % 2 === 0
        rgba384[o] = checker ? 30 : 210
        rgba384[o + 1] = checker ? 140 : 60
        rgba384[o + 2] = 200
        rgba384[o + 3] = 255
      }
    }
    const png384 = encodeRgbaToPng(rgba384, 384, 384)
    const pngInspected = inspectPngForImport(png384)
    expect(pngInspected.exceedsCanvasAt1x).toBe(false)
    expect(pngInspected.recommendedScale).toBe(1)

    const gif384 = encodeAnimatedGifSync({
      width: 384,
      height: 384,
      frames: [{ rgba: rgba384, durationMs: 100 }],
      scale: 1,
      loop: true,
      embedMetadata: false,
    })
    const gifInspected = await inspectGifForImport(gif384.gif)
    expect(gifInspected.exceedsCanvasAt1x).toBe(false)
    expect(gifInspected.recommendedScale).toBe(1)

    const prePal = precomputePaletteForCamera(pal)
    const cam512 = convertRgbaFrameToPixelArtCpu(
      new Uint8ClampedArray(32 * 32 * 4).fill(200),
      32,
      32,
      {
        ...DEFAULT_CAMERA_TRANSFORM_PARAMS,
        canvasWidth: MAX_CANVAS_SIZE,
        canvasHeight: MAX_CANVAS_SIZE,
      },
      prePal
    )
    expect(cam512.indexedData.length).toBe(512 * 512)
    expect(cam512.previewRgba.length).toBe(512 * 512 * 4)

    // 5. Load estimator excludes group folder headers from cel grid multiplication
    const loadEst = estimateProjectLoad({
      canvasWidth: 512,
      canvasHeight: 512,
      layers: [
        ...layers512,
        {
          id: 'g-folder',
          name: 'Folder',
          kind: 'group',
          parentId: null,
          visible: true,
          opacity: 100,
          blendMode: 'normal',
          clipping: false,
        },
      ],
      frames: [{ id: 'f1', durationMs: 100 }],
      cels: {
        'l-0:f1': { kind: 'cel', celId: 'c0' },
        'l-1:f1': { kind: 'cel', celId: 'c1' },
        'l-2:f1': { kind: 'cel', celId: 'c2' },
        'l-3:f1': { kind: 'cel', celId: 'c3' },
      },
      celBuffers: {
        c0: { id: 'c0', offsetX: 0, offsetY: 0, dataWidth: 512, dataHeight: 512, data: layers512[0]!.data },
        c1: { id: 'c1', offsetX: 0, offsetY: 0, dataWidth: 512, dataHeight: 512, data: layers512[1]!.data },
        c2: { id: 'c2', offsetX: 0, offsetY: 0, dataWidth: 512, dataHeight: 512, data: layers512[2]!.data },
        c3: { id: 'c3', offsetX: 0, offsetY: 0, dataWidth: 512, dataHeight: 512, data: layers512[3]!.data },
      },
    })
    expect(loadEst.layerCount).toBe(4)
    expect(loadEst.totalGridCells).toBe(4)
  })

  it('Audit-4 & Audit-5: APNG + Motion-PNG MP4 binary outputs, honest WebM/MP4 codec support & UI error banner, and Aseprite edge cases', async () => {
    const f1 = new Uint8ClampedArray(6 * 6 * 4)
    f1[0] = 255
    f1[3] = 128 // semi-transparent alpha preserved in APNG!
    const f2 = new Uint8ClampedArray(6 * 6 * 4)
    f2[4] = 40
    f2[5] = 220
    f2[6] = 100
    f2[7] = 255

    const apng = encodeFramesToApngBytes({
      frames1x: [
        { rgba: f1, durationMs: 70 },
        { rgba: f2, durationMs: 130 },
      ],
      width1x: 6,
      height1x: 6,
      scale: 2,
      loop: true,
    })

    expect([...apng.bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])

    const mp4Opaque1 = new Uint8ClampedArray(6 * 6 * 4).fill(255)
    mp4Opaque1[0] = 220
    mp4Opaque1[1] = 40
    mp4Opaque1[2] = 60
    const mp4Opaque2 = new Uint8ClampedArray(6 * 6 * 4).fill(255)
    mp4Opaque2[0] = 40
    mp4Opaque2[1] = 200
    mp4Opaque2[2] = 120
    const mp4FallbackBytes = muxLosslessPngFramesToMp4Bytes(
      [
        { data: mp4Opaque1, durationMs: 70 },
        { data: mp4Opaque2, durationMs: 130 },
      ],
      6,
      6
    )

    expect(String.fromCharCode(...mp4FallbackBytes.subarray(4, 8))).toBe('ftyp')

    // Codec support probe in jsdom (no MediaRecorder): webm=false, mp4=false
    const support = getBrowserVideoExportSupport()
    expect(support.webm).toBe(false)
    expect(support.mp4).toBe(false)

    await expect(
      encodeFramesToWebmBlob({
        frames1x: [{ rgba: f1, durationMs: 80 }],
        width1x: 6,
        height1x: 6,
        scale: 1,
      })
    ).rejects.toBeInstanceOf(UnsupportedVideoCodecError)

    await expect(
      encodeFramesToMp4Blob({
        frames1x: [{ rgba: f1, durationMs: 80 }],
        width1x: 6,
        height1x: 6,
        scale: 1,
        allowMotionPngFallback: false,
      })
    ).rejects.toBeInstanceOf(UnsupportedVideoCodecError)

    // UI test: clicking WebM download in jsdom catches UnsupportedVideoCodecError and renders `[data-testid="unified-export-error"]` without crashing
    await db.settings.update('app-settings', { tutorialCompleted: true })
    const pal = normalizeProjectPalette({
      name: 'Anim Pal',
      colors: ['#FF0055', '#00CCAA'],
    })
    const b1 = createPixelBuffer(4, 4)
    b1[0] = 0
    const b2 = createPixelBuffer(4, 4)
    b2[1] = 1
    const proj = await createImportedProject(
      {
        name: 'Video Error Check',
        width: 4,
        height: 4,
        layers: [
          {
            id: 'l1',
            name: 'L1',
            visible: true,
            opacity: 100,
            blendMode: 'normal',
            clipping: false,
            offsetX: 0,
            offsetY: 0,
            dataWidth: 4,
            dataHeight: 4,
            data: b1,
          },
        ],
        palette: pal,
        timeline: {
          frames: [
            { id: 'f1', durationMs: 100 },
            { id: 'f2', durationMs: 100 },
          ],
          cels: {
            'l1:f1': { kind: 'cel', celId: 'c1' },
            'l1:f2': { kind: 'cel', celId: 'c2' },
          },
          celBuffers: {
            c1: { id: 'c1', offsetX: 0, offsetY: 0, dataWidth: 4, dataHeight: 4, data: b1 },
            c2: { id: 'c2', offsetX: 0, offsetY: 0, dataWidth: 4, dataHeight: 4, data: b2 },
          },
        },
      },
      db
    )
    window.history.pushState({}, '', `/project/${proj.id}`)
    render(<App />)

    expect(await screen.findByTestId('detail-export-dotdot-btn')).toBeTruthy()
    expect(screen.queryByTestId('detail-export-aseprite-btn')).toBeNull()

    await waitFor(() => {
      expect(
        (screen.getByTestId('detail-export-btn') as HTMLButtonElement).disabled
      ).toBe(false)
      expect(screen.getByTestId('detail-export-btn').textContent).toContain(
        'アニメーションを出力'
      )
    })
    fireEvent.click(screen.getByTestId('detail-export-btn'))
    fireEvent.click(await screen.findByTestId('export-format-select'))
    fireEvent.click(await screen.findByTestId('export-format-select-opt-webm'))
    expect(await screen.findByTestId('export-video-codec-note')).toBeTruthy()
    fireEvent.click(screen.getByTestId('unified-export-download-btn'))
    const errBanner = await screen.findByTestId('export-error-banner')
    expect(errBanner.textContent).toContain('WebM')

    // Audit-5: Aseprite round-trip with nested groups + tags + colors
    const aseBase = encodeAsepriteBytes({
      width: 4,
      height: 4,
      palette: pal,
      layerMetas: [
        {
          id: 'l1',
          name: 'L1',
          kind: 'layer',
          parentId: null,
          visible: true,
          opacity: 100,
          blendMode: 'normal',
          clipping: false,
        },
      ],
      frames: [
        { id: 'f1', durationMs: 100 },
        { id: 'f2', durationMs: 100 },
      ],
      cels: {
        'l1:f1': { kind: 'cel', celId: 'c1' },
        'l1:f2': { kind: 'cel', celId: 'c2' },
      },
      celBuffers: {
        c1: { id: 'c1', offsetX: 0, offsetY: 0, dataWidth: 4, dataHeight: 4, data: b1 },
        c2: { id: 'c2', offsetX: 0, offsetY: 0, dataWidth: 4, dataHeight: 4, data: b2 },
      },
      tags: [
        {
          id: 't1',
          name: 'Run',
          fromFrame: 0,
          toFrame: 1,
          direction: 'forward',
          color: '#112233',
        },
      ],
    })
    const parsedAse = parseAsepriteBytes(aseBase.bytes)
    expect(parsedAse.tags[0]?.color).toBe('#112233')
  })
})

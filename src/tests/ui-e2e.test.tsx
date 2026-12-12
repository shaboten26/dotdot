import { describe, expect, it, beforeAll, afterEach } from 'vitest'
import { act, render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { App } from '../App'
import { PixelNumberInput } from '../components/common/PixelNumberInput'
import { db } from '../db/database'

afterEach(() => {
  cleanup()
})

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => {
    return {
      save: () => {},
      restore: () => {},
      scale: () => {},
      translate: () => {},
      setTransform: () => {},
      resetTransform: () => {},
      clearRect: () => {},
      fillRect: () => {},
      strokeRect: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {},
      fill: () => {},
      arc: () => {},
      setLineDash: () => {},
      putImageData: () => {},
      drawImage: () => {},
      strokeText: () => {},
      fillText: () => {},
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      imageSmoothingEnabled: false,
    } as unknown as CanvasRenderingContext2D
  }) as unknown as typeof HTMLCanvasElement.prototype.getContext

  if (!URL.createObjectURL) {
    URL.createObjectURL = () => 'blob:mock-png-url'
  }
  if (!URL.revokeObjectURL) {
    URL.revokeObjectURL = () => {}
  }
})

describe('PixelNumberInput', () => {
  it('keeps arbitrary text while editing and normalizes only on blur or Enter', () => {
    function Example() {
      const [value, setValue] = useState(64)
      return <>
        <PixelNumberInput aria-label="Width" min={1} max={512} value={value} onChange={setValue} />
        <output>{value}</output>
      </>
    }
    render(<Example />)
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Width' })
    act(() => input.focus())
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    expect(screen.getByRole('status').textContent).toBe('64')
    fireEvent.change(input, { target: { value: 'abc' } })
    expect(input.value).toBe('abc')
    fireEvent.blur(input)
    expect(input.value).toBe('1')
    fireEvent.change(input, { target: { value: '９９９' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.value).toBe('512')
    fireEvent.change(input, { target: { value: '  ' } })
    fireEvent.blur(input)
    expect(input.value).toBe('1')
  })
})

describe('Full React UI Workflow Integration Tests', () => {
  it('starts on Empty Gallery, creates artwork -> Editor, toggles tool options on re-tap, uses Transparent Slot & Multi-Layer selection, navigates Gallery -> Viewing Screen -> Editor, and tests PNG 4000px export & Settings', async () => {
    window.history.pushState({}, '', '/')
    render(<App />)

    // 1. App starts on Gallery with Empty State (no auto-created empty canvas)
    const emptyCreateBtn = await screen.findByTestId('empty-create-artwork-btn')
    expect(emptyCreateBtn).toBeTruthy()
    expect(await db.projects.count()).toBe(0)

    // 2. Open New Artwork modal, verify 5 standard presets, pick 24x24, create -> navigates to /editor/:id
    fireEvent.click(emptyCreateBtn)
    expect(screen.getByTestId('builtin-preset-16x16')).toBeTruthy()
    expect(screen.getByTestId('builtin-preset-128x128')).toBeTruthy()
    fireEvent.change(screen.getByTestId('new-project-name-input'), {
      target: { value: 'Retro Cat' },
    })
    const user = userEvent.setup()
    const width = screen.getByTestId<HTMLInputElement>('new-project-width-input')
    const height = screen.getByTestId<HTMLInputElement>('new-project-height-input')
    await user.clear(width)
    expect(width.value).toBe('')
    await user.type(width, '24')
    await user.clear(height)
    expect(width.value).toBe('24')
    await user.type(height, '24')
    await user.click(screen.getByTestId('confirm-create-artwork-btn'))
    await waitFor(async () => {
      const project = await db.projects.toCollection().first()
      expect([project?.width, project?.height]).toEqual([24, 24])
    })

    // 3. Editor loads with Draw button & Transparent Color Slot at leftmost position
    const drawBtn = await screen.findByTestId('draw-button')
    expect(drawBtn.textContent).toContain('描く')
    expect(screen.queryByTestId('tool-detail-panel')).toBeNull()
    expect(screen.getByTestId('quick-color-transparent')).toBeTruthy()

    // 4. Re-tapping active tool ('pen') opens detail panel; tapping again closes it
    const penBtn = screen.getByTestId('tool-pen')
    fireEvent.click(penBtn)
    expect(await screen.findByTestId('tool-detail-panel')).toBeTruthy()
    expect(screen.getByTestId('toggle-pixel-perfect').getAttribute('aria-checked')).toBe('true')

    fireEvent.click(penBtn)
    await waitFor(() => {
      expect(screen.queryByTestId('tool-detail-panel')).toBeNull()
    })

    // Re-open pen options, then tap another tool ('shape') -> closes previous detail panel and selects 'shape'
    fireEvent.click(penBtn)
    expect(await screen.findByTestId('tool-detail-panel')).toBeTruthy()
    const shapeBtn = screen.getByTestId('tool-shape')
    fireEvent.click(shapeBtn)
    await waitFor(() => {
      expect(screen.queryByTestId('tool-detail-panel')).toBeNull()
    })

    // Tap 'shape' a second time -> opens Shape detail panel with 'Fill' PixelCheckbox
    fireEvent.click(shapeBtn)
    const fillCheckbox = await screen.findByTestId('shape-filled-checkbox')
    expect(fillCheckbox.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(fillCheckbox)
    expect(fillCheckbox.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(shapeBtn)

    // 5. Place shape in 2 steps via Draw button -> Floating Transform Bar -> Rotate 5° & 90° -> Commit -> Undo & Redo
    fireEvent.pointerDown(drawBtn, { pointerId: 1 })
    fireEvent.pointerUp(drawBtn, { pointerId: 1 })
    fireEvent.pointerDown(drawBtn, { pointerId: 2 })
    fireEvent.pointerUp(drawBtn, { pointerId: 2 })

    const transformPanel = await screen.findByTestId('transform-panel')
    fireEvent.click(screen.getByTestId('rot-right-5'))
    expect(transformPanel.textContent).toContain('5°')
    fireEvent.click(screen.getByTestId('rot-right-90'))
    expect(transformPanel.textContent).toContain('95°')
    fireEvent.click(screen.getByTestId('commit-shape-btn'))

    const undoBtn = screen.getByTestId('undo-btn') as HTMLButtonElement
    await waitFor(() => {
      expect(undoBtn.disabled).toBe(false)
    })
    fireEvent.click(undoBtn)
    const redoBtn = screen.getByTestId('redo-btn') as HTMLButtonElement
    await waitFor(() => {
      expect(redoBtn.disabled).toBe(false)
    })
    fireEvent.click(redoBtn)

    // 6. Dedicated Layers Tab (on mobile `<900px` lower tab is shown; on desktop `>=900px` right-docked PC Layers panel is already visible!)
    expect(screen.queryByTestId('open-layers-btn')).toBeNull()
    const lowerLayersTab = screen.queryByTestId('workspace-tab-layers')
    if (lowerLayersTab) {
      fireEvent.click(lowerLayersTab)
    }
    fireEvent.click(await screen.findByTestId('add-layer-btn'))
    await waitFor(() => {
      if (lowerLayersTab) {
        expect(screen.getByTestId('workspace-tab-layers').textContent).toContain('2')
      } else {
        expect(screen.getByTestId('pc-layers-panel').textContent).toContain('2')
      }
    })
    const moreButtons = screen.getAllByLabelText('その他の操作')
    fireEvent.click(moreButtons[0]!)
    const clipCheck = await screen.findByTestId('toggle-clipping-btn')
    fireEvent.click(clipCheck)
    expect(clipCheck.getAttribute('aria-checked')).toBe('true')
    const lowerToolsTab = screen.queryByTestId('workspace-tab-tools')
    if (lowerToolsTab) {
      fireEvent.click(lowerToolsTab)
    }

    // 7. Palette Sheet: Edit HEX directly
    fireEvent.click(screen.getByTestId('open-palette-btn'))
    fireEvent.click(await screen.findByTestId('color-tab-hex'))
    fireEvent.change(screen.getByTestId('hex-direct-input'), {
      target: { value: '#46827A' },
    })
    fireEvent.blur(screen.getByTestId('hex-direct-input'))
    fireEvent.keyDown(window, { key: 'Escape' })

    // 8. Navigate back to Gallery -> verify Gallery Tile Size switcher (`極小 / 小 / 標準 / 大`) & tapping artwork tile opens Project Viewing Screen (`/project/:id`)!
    fireEvent.click(screen.getByTestId('nav-gallery-btn'))
    const createdProj = (await db.projects.toArray())[0]!
    const galleryGrid = await screen.findByTestId('gallery-artwork-grid')
    expect(galleryGrid.getAttribute('data-tile-size')).toBe('standard')
    fireEvent.click(screen.getByTestId('gallery-tile-size-compact'))
    await waitFor(() => {
      expect(galleryGrid.getAttribute('data-tile-size')).toBe('compact')
    })
    fireEvent.click(screen.getByTestId('gallery-tile-size-large'))
    await waitFor(() => {
      expect(galleryGrid.getAttribute('data-tile-size')).toBe('large')
    })
    fireEvent.click(screen.getByTestId('gallery-tile-size-standard'))
    await waitFor(() => {
      expect(galleryGrid.getAttribute('data-tile-size')).toBe('standard')
    })
    fireEvent.click(await screen.findByTestId(`gallery-tile-${createdProj.id}`))

    // Verify we are on Project Viewing Screen (`/project/:id`), NOT directly in Editor!
    expect(await screen.findByTestId('detail-open-editor-btn')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByTestId('detail-project-size').textContent).not.toBe('—')
    })
    const detailExportBtn = screen.getByTestId('detail-export-btn')
    expect(detailExportBtn.textContent).toContain('画像を出力')
    // 1-frame artwork MUST hide frameCount and MUST NOT show Sprite Sheet export on Detail page
    expect(screen.queryByTestId('detail-frame-count')).toBeNull()
    expect(screen.queryByTestId('detail-export-spritesheet-btn')).toBeNull()

    // Open Unified Export modal -> verify default PNG & ~2000px scale for 24x24 (83x = 1992x1992px)
    fireEvent.click(detailExportBtn)
    const outSize = await screen.findByTestId('export-output-dimensions')
    expect(outSize.textContent).toContain('1992 × 1992 px')
    expect(screen.getByTestId('unified-export-download-btn')).toBeTruthy()
    expect(screen.getByTestId('unified-export-share-btn')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    // 9. Navigate to Settings -> Test Live UI Size Preview, Presets, Languages (ko / en), and Dark/Light themes
    fireEvent.click(screen.getByTestId('detail-back-btn'))
    fireEvent.click(await screen.findByTestId('gallery-settings-btn'))

    expect(await screen.findByTestId('ui-size-live-preview')).toBeTruthy()
    const largePresetBtn = await screen.findByTestId('ui-preset-large')
    fireEvent.click(largePresetBtn)
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--tool-icon-size')).toBe(
        '20px'
      )
      expect(document.documentElement.style.getPropertyValue('--draw-btn-vh')).toBe(
        '15dvh'
      )
    })

    const compactPresetBtn = await screen.findByTestId('ui-preset-compact')
    fireEvent.click(compactPresetBtn)
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--tool-icon-size')).toBe(
        '14px'
      )
      expect(document.documentElement.style.getPropertyValue('--draw-btn-vh')).toBe(
        '9dvh'
      )
    })

    fireEvent.click(screen.getByTestId('ui-size-reset-btn'))
    await waitFor(() => {
      expect(document.documentElement.style.getPropertyValue('--tool-icon-size')).toBe(
        '16px'
      )
    })

    fireEvent.click(screen.getByTestId('settings-language-select'))
    fireEvent.click(await screen.findByTestId('settings-language-select-opt-ko'))
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('ko')
      expect(screen.getByText('환경 설정')).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId('settings-language-select'))
    fireEvent.click(await screen.findByTestId('settings-language-select-opt-es'))
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('es')
      expect(screen.getByText('Ajustes')).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId('settings-language-select'))
    fireEvent.click(await screen.findByTestId('settings-language-select-opt-en'))
    await waitFor(() => {
      expect(document.documentElement.lang).toBe('en')
      expect(screen.getByText('Settings')).toBeTruthy()
    })

    fireEvent.click(screen.getByTestId('theme-btn-dark'))
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(true)
    })
    fireEvent.click(screen.getByTestId('theme-btn-light'))
    await waitFor(() => {
      expect(document.documentElement.classList.contains('dark')).toBe(false)
    })
  }, 15000)
})

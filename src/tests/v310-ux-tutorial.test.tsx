import { beforeEach, describe, expect, it } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { APP_VERSION, db, resetAllAppData } from '../db/database'
import { translate } from '../i18n/translations'

describe('v3.1.0 UX, Palette 1-Step Undo Coalescing, Toolbar Layout & Interactive Tutorial', () => {
  beforeEach(async () => {
    await resetAllAppData(db)
    window.history.pushState({}, '', '/')
  })

  it('1. Grayscale badge wording is updated to "白黒表示" and APP_VERSION is unified at 3.2.7', () => {
    expect(APP_VERSION).toBe('3.2.7')
    expect(translate('ja', 'grayscalePreviewActiveBadge')).toBe('白黒表示')
    expect(translate('ko', 'grayscalePreviewActiveBadge')).toBe('흑백 표시')
  })

  it('2. Gallery places full-width "新しく描く" above the Sort + Display-size toolbar row (not in top header) & runs the 4-step interactive tutorial', async () => {
    render(<App />)

    const toolbarSection = await screen.findByTestId('gallery-toolbar-section')
    const newArtworkRow = await screen.findByTestId('gallery-new-artwork-row')
    const toolbarRow = await screen.findByTestId('gallery-toolbar-row')
    const newArtworkBtn = await screen.findByTestId('new-artwork-btn')
    const tileSizeGroup = screen.getByTestId('gallery-tile-size-group')

    // Verify `new-artwork-btn` is full-width (`w-full`) inside `gallery-new-artwork-row` above `gallery-toolbar-row`, and NOT inside `<header>`
    expect(toolbarSection.contains(newArtworkRow)).toBe(true)
    expect(newArtworkRow.contains(newArtworkBtn)).toBe(true)
    expect(newArtworkBtn.className).toContain('w-full')
    expect(toolbarRow.contains(tileSizeGroup)).toBe(true)
    const headerEl = document.querySelector('header')!
    expect(headerEl.contains(newArtworkBtn)).toBe(false)
    expect(screen.queryByTestId('gallery-open-tutorial-btn')).toBeNull()

    // First-time visit auto-starts Step 1/4 tutorial & highlights `new-artwork-btn`
    const guideCard = await screen.findByTestId('tutorial-guide-card')
    expect(guideCard.getAttribute('data-tutorial-step')).toBe('1')
    expect(newArtworkBtn.className).toContain('tutorial-spotlight-btn')

    // Clicking `new-artwork-btn` opens New Artwork modal at Step 2/4 and highlights `confirm-create-artwork-btn`
    fireEvent.click(newArtworkBtn)
    expect(await screen.findByTestId('tutorial-new-modal-banner')).toBeTruthy()
    const confirmCreateBtn = screen.getByTestId('confirm-create-artwork-btn')
    expect(confirmCreateBtn.className).toContain('tutorial-spotlight-btn')

    // Confirming creation navigates to EditorPage at Step 3/4
    fireEvent.click(confirmCreateBtn)
    await waitFor(() => {
      expect(
        screen.getByTestId('tutorial-guide-card').getAttribute('data-tutorial-step')
      ).toBe('3')
    })

    // Advance to Step 4/4 and finish tutorial -> persists `tutorialCompleted = true`
    fireEvent.click(screen.getByTestId('tutorial-next-btn'))
    await waitFor(() => {
      expect(
        screen.getByTestId('tutorial-guide-card').getAttribute('data-tutorial-step')
      ).toBe('4')
    })
    expect(screen.getByTestId('editor-menu-btn').className).toContain(
      'tutorial-spotlight-btn'
    )

    fireEvent.click(screen.getByTestId('tutorial-finish-btn'))
    await waitFor(async () => {
      expect(screen.queryByTestId('tutorial-guide-card')).toBeNull()
      const savedSettings = await db.settings.get('app-settings')
      expect(savedSettings?.tutorialCompleted).toBe(true)
    })
  })

  it('keeps HEX drafts unchanged until commit and preserves the wheel hue through white and black', async () => {
    render(<App />)
    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(screen.getByTestId('confirm-create-artwork-btn'))
    fireEvent.click(await screen.findByTestId('open-palette-btn'))
    fireEvent.click(await screen.findByTestId('color-tab-hex'))
    const input = screen.getByTestId<HTMLInputElement>('hex-direct-input')
    fireEvent.click(screen.getByTestId('sheet-color-0'))
    const swatch = screen.getByTestId('sheet-color-0')
    const original = swatch.style.backgroundColor
    input.focus()
    for (const value of ['', '#0', '#00F', '#00FF', '#00FF00']) {
      fireEvent.change(input, { target: { value } })
      expect(input.value).toBe(value)
      expect(swatch.style.backgroundColor).toBe(original)
    }
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(swatch.style.backgroundColor).toBe('rgb(0, 255, 0)')
    fireEvent.change(input, { target: { value: '#bad!' } })
    fireEvent.blur(input)
    expect(input.value).toBe('#00FF00')
    fireEvent.click(screen.getByTestId('color-tab-wheel'))
    const canvas = screen.getByTestId('palette-pixel-color-wheel').querySelector('canvas')!
    // jsdom has no layout; the wheel uses 256px fallback dimensions.
    fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: 100 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 64, clientY: 64 })
    expect(swatch.style.backgroundColor).toBe('rgb(255, 255, 255)')
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 192, clientY: 192 })
    expect(swatch.style.backgroundColor).toBe('rgb(0, 0, 0)')
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 192, clientY: 64 })
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(swatch.style.backgroundColor).toBe('rgb(0, 255, 0)')
    fireEvent.click(screen.getByTestId('color-tab-hsv'))
    const sliders = screen.getAllByRole('slider')
    expect(sliders[0]?.getAttribute('aria-valuenow')).toBe('120')
    for (const slider of sliders) {
      expect(slider.querySelector<HTMLElement>('[data-slider-gradient]')?.style.backgroundImage).toContain('linear-gradient')
    }
  })

  it('3. Palette Sheet coalesces multiple color wheel / HEX / add-color edits into a single Undo entry upon close, and pushes 0 entries if unchanged', async () => {
    render(<App />)

    // Create a fresh artwork
    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(await screen.findByTestId('confirm-create-artwork-btn'))

    const undoBtn = await screen.findByTestId('undo-btn')
    expect((undoBtn as HTMLButtonElement).disabled).toBe(true)

    // Case A: Open PaletteSheet and close immediately without changing colors -> still 0 Undo entries!
    fireEvent.click(screen.getByTestId('open-palette-btn'))
    await screen.findByTestId('palette-pixel-color-wheel')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('palette-pixel-color-wheel')).toBeNull()
    })
    expect((screen.getByTestId('undo-btn') as HTMLButtonElement).disabled).toBe(
      true
    )

    // Record original first swatch color
    const firstSwatchBefore = (
      screen.getByTestId('quick-color-0') as HTMLElement
    ).style.backgroundColor

    // Case B: Open PaletteSheet, perform MULTIPLE rapid color edits (HEX changes + Add Color + more HEX edits)
    fireEvent.click(screen.getByTestId('open-palette-btn'))
    fireEvent.click(await screen.findByTestId('color-tab-hex'))
    const hexInput = screen.getByTestId('hex-direct-input')

    fireEvent.change(hexInput, { target: { value: '#112233' } })
    fireEvent.change(hexInput, { target: { value: '#223344' } })
    fireEvent.change(hexInput, { target: { value: '#334455' } })
    fireEvent.change(hexInput, { target: { value: '#445566' } })
    fireEvent.change(hexInput, { target: { value: '#556677' } })
    fireEvent.blur(hexInput)
    fireEvent.click(screen.getByTestId('palette-add-color'))
    fireEvent.change(screen.getByTestId('hex-direct-input'), {
      target: { value: '#ABCDEF' },
    })

    fireEvent.blur(screen.getByTestId('hex-direct-input'))

    // Close PaletteSheet -> ALL edits coalesce into ONE single Undo history entry!
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByTestId('hex-direct-input')).toBeNull()
    })

    const undoBtnAfterClose = screen.getByTestId(
      'undo-btn'
    ) as HTMLButtonElement
    expect(undoBtnAfterClose.disabled).toBe(false)

    // Clicking Undo ONCE reverts the entire palette edit session (both color wheel/HEX changes AND added color)
    fireEvent.click(undoBtnAfterClose)
    await waitFor(() => {
      expect(
        (screen.getByTestId('undo-btn') as HTMLButtonElement).disabled
      ).toBe(true)
    })
    expect(
      (screen.getByTestId('quick-color-0') as HTMLElement).style.backgroundColor
    ).toBe(firstSwatchBefore)
  })

  it('4. Overflow truncation ("…") is applied on PC Keyboard Shortcuts labels/menus and Settings displays the current version + updated Legal docs', async () => {
    render(<App />)

    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(await screen.findByTestId('confirm-create-artwork-btn'))

    // Check Editor auxiliary menu shortcuts item truncation
    fireEvent.click(await screen.findByTestId('editor-menu-btn'))
    const menuShortcutsBtn = await screen.findByTestId('menu-open-shortcuts-btn')
    expect(menuShortcutsBtn.className).toContain('min-w-0')
    expect(
      menuShortcutsBtn.querySelector('span:last-child')?.className
    ).toContain('truncate')
    fireEvent.click(screen.getByTestId('nav-settings-btn'))

    // Check Settings v3.1.0, tutorial replay button, and LegalDocsModal updated WebRTC + Web Analytics clauses
    expect(await screen.findByText(`v${APP_VERSION}`)).toBeTruthy()
    expect(screen.getByTestId('settings-restart-tutorial-btn')).toBeTruthy()

    fireEvent.click(screen.getByTestId('open-privacy-btn'))
    const privacyContent = await screen.findByTestId('legal-content-privacy')
    expect(privacyContent.textContent).toContain('WebRTC')
    expect(privacyContent.textContent).toContain('Cloudflare Web Analytics')
  })
})

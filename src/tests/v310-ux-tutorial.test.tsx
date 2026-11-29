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

  it('1. Grayscale badge wording is updated to "白黒表示" and APP_VERSION is unified at 3.1.0', () => {
    expect(APP_VERSION).toBe('3.1.0')
    expect(translate('ja', 'grayscalePreviewActiveBadge')).toBe('白黒表示')
    expect(translate('ko', 'grayscalePreviewActiveBadge')).toBe('흑백 표시')
  })

  it('2. Gallery places "新しく描く" on the left of the display-size toolbar row (not in top header) & runs the 4-step interactive tutorial', async () => {
    render(<App />)

    const toolbarRow = await screen.findByTestId('gallery-toolbar-row')
    const newArtworkBtn = await screen.findByTestId('new-artwork-btn')
    const tileSizeGroup = screen.getByTestId('gallery-tile-size-group')

    // Verify `new-artwork-btn` lives inside `gallery-toolbar-row` (same row as `gallery-tile-size-group`) and NOT inside `<header>`
    expect(toolbarRow.contains(newArtworkBtn)).toBe(true)
    expect(toolbarRow.contains(tileSizeGroup)).toBe(true)
    const headerEl = document.querySelector('header')!
    expect(headerEl.contains(newArtworkBtn)).toBe(false)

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
    fireEvent.click(screen.getByTestId('palette-add-color'))
    fireEvent.change(screen.getByTestId('hex-direct-input'), {
      target: { value: '#ABCDEF' },
    })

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

  it('4. Overflow truncation ("…") is applied on PC Keyboard Shortcuts labels/menus and Settings displays v3.1.0 + updated Legal docs', async () => {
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
    expect(await screen.findByText('v3.1.0')).toBeTruthy()
    expect(screen.getByTestId('settings-restart-tutorial-btn')).toBeTruthy()

    fireEvent.click(screen.getByTestId('open-privacy-btn'))
    const privacyContent = await screen.findByTestId('legal-content-privacy')
    expect(privacyContent.textContent).toContain('WebRTC')
    expect(privacyContent.textContent).toContain('Cloudflare Web Analytics')
  })
})

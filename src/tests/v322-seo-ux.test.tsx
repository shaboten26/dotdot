// @ts-expect-error The static about page uses browser-native JavaScript.
import { locales, selectLocale } from '../../public/about/locales.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { SelectionReadyBar, ActiveMoveBar } from '../components/editor/ToolPanels'
import { I18nContext } from '../i18n/I18nContext'
import { APP_VERSION, db, resetAllAppData, SUPPORTED_LANGUAGE_CODES } from '../db/database'
import { createPixelBuffer, TRANSPARENT_INDEX } from '../engine/pixelBuffer'
import {
  computeScaledSelectionPlacement,
  computeTransformedSelectionContent,
  extractSelectedDrawnContentFromLayer,
  hasSelectedDrawnPixelsOnLayer,
  scaleWorldSelectionOnLayer,
  selectWorldRectangleMask,
} from '../engine/selection'
import {
  DARK_THEME_VARIANTS,
  LIGHT_THEME_VARIANTS,
} from '../theme/themes'
import { translate } from '../i18n/translations'
import type { LayerRuntime } from '../types'

function srgbChannelToLinear(v: number): number {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '')
  const r = Number.parseInt(clean.slice(0, 2), 16)
  const g = Number.parseInt(clean.slice(2, 4), 16)
  const b = Number.parseInt(clean.slice(4, 6), 16)
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  )
}

function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  const lighter = Math.max(l1, l2)
  const darker = Math.min(l1, l2)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('v3.2.2 Transform Selected Pixels (Drawn Content Only, Non-Integer Slider & Corner Resize), Exporting Status, WCAG & SEO/OGP Suite', () => {
  beforeEach(async () => {
    await resetAllAppData(db)
    window.history.pushState({}, '', '/')
  })

  it('1. Transform Selected Pixels scales ONLY drawn non-transparent pixels inside a loose selection (NEVER growing an empty selection box)', async () => {
    expect(APP_VERSION).toBe('3.2.8')

    const jaCtx = {
      language: 'ja' as const,
      t: (k: Parameters<typeof translate>[1]) => translate('ja', k),
    }

    // SelectionReadyBar strictly renders ONLY 2 buttons ("移動・変形" and "選択解除")
    const { unmount: unmountReady } = render(
      <I18nContext.Provider value={jaCtx}>
        <SelectionReadyBar onStartMove={() => {}} onClearSelection={() => {}} />
      </I18nContext.Provider>
    )
    const readyBar = screen.getByTestId('selection-ready-bar')
    expect(readyBar.querySelectorAll('button').length).toBe(2)
    expect(screen.getByTestId('quick-start-selection-move-btn')).toBeTruthy()
    expect(screen.getByTestId('quick-clear-selection-btn')).toBeTruthy()
    unmountReady()

    // CRITICAL ENGINE VERIFICATION:
    // Draw a 4x4 sprite near top-left at (2..5, 2..5) on a 32x32 layer,
    // then select a HUGE 24x24 rectangle (0..23, 0..23) with tons of empty transparent space around it!
    const buf = createPixelBuffer(32, 32)
    for (let y = 2; y <= 5; y++) {
      for (let x = 2; x <= 5; x++) {
        buf[y * 32 + x] = x < 4 ? 1 : 2
      }
    }
    // Also place an UNSELECTED pixel at (28, 28) to ensure unselected pixels stay untouched
    buf[28 * 32 + 28] = 7

    const layer: LayerRuntime = {
      id: 'l1',
      name: 'Layer 1',
      kind: 'layer',
      parentId: null,
      visible: true,
      locked: false,
      opacity: 100,
      blendMode: 'normal',
      clipping: false,
      offsetX: 0,
      offsetY: 0,
      dataWidth: 32,
      dataHeight: 32,
      data: buf,
    }

    // Empty selection (no drawn pixels inside [10..20, 10..20]) MUST NOT grow selection frame!
    const emptyWs = selectWorldRectangleMask({ x: 10, y: 10 }, { x: 20, y: 20 })
    expect(hasSelectedDrawnPixelsOnLayer(layer, emptyWs)).toBe(false)
    expect(scaleWorldSelectionOnLayer(layer, emptyWs, 2)).toBeNull()

    // Loose 24x24 selection [0..23, 0..23] around the 4x4 sprite at (2..5, 2..5):
    const looseWs = selectWorldRectangleMask({ x: 0, y: 0 }, { x: 23, y: 23 })
    expect(hasSelectedDrawnPixelsOnLayer(layer, looseWs)).toBe(true)

    const extracted = extractSelectedDrawnContentFromLayer(layer, looseWs)
    expect(extracted.hasDrawnPixels).toBe(true)
    expect(extracted.contentOriginX).toBe(2)
    expect(extracted.contentOriginY).toBe(2)
    expect(extracted.contentWidth).toBe(4)
    expect(extracted.contentHeight).toBe(4)

    // Scale by non-integer 1.5x (150%):
    // ONLY the 4x4 drawn sprite becomes 6x6 centered around its OWN center (4,4) -> [1..6, 1..6]!
    // The 24x24 empty selection frame is NOT expanded to 36x36!
    const up15x = scaleWorldSelectionOnLayer(layer, looseWs, 1.5)
    expect(up15x).not.toBeNull()
    expect(up15x!.nextWorldSelection.width).toBe(6)
    expect(up15x!.nextWorldSelection.height).toBe(6)
    expect(up15x!.nextWorldSelection.originX).toBe(1)
    expect(up15x!.nextWorldSelection.originY).toBe(1)
    // Left 3 columns of 6x6 are color index 1; right 3 columns are color index 2 (zero blur)
    expect(up15x!.nextLayer.data[1 * 32 + 1]).toBe(1)
    expect(up15x!.nextLayer.data[1 * 32 + 3]).toBe(1)
    expect(up15x!.nextLayer.data[1 * 32 + 4]).toBe(2)
    expect(up15x!.nextLayer.data[6 * 32 + 6]).toBe(2)
    // Unselected pixel at (28, 28) remains untouched
    expect(up15x!.nextLayer.data[28 * 32 + 28]).toBe(7)

    // Non-integer downscale 6x6 * (2/3) -> 4x4 back at [2..5, 2..5], outer ring cleanly cleared
    const downTwoThirds = scaleWorldSelectionOnLayer(
      up15x!.nextLayer,
      up15x!.nextWorldSelection,
      4 / 6
    )
    expect(downTwoThirds).not.toBeNull()
    expect(downTwoThirds!.nextWorldSelection.width).toBe(4)
    expect(downTwoThirds!.nextWorldSelection.height).toBe(4)
    expect(downTwoThirds!.nextWorldSelection.originX).toBe(2)
    expect(downTwoThirds!.nextLayer.data[1 * 32 + 1]).toBe(TRANSPARENT_INDEX)
    expect(downTwoThirds!.nextLayer.data[2 * 32 + 2]).toBe(1)
    expect(downTwoThirds!.nextLayer.data[2 * 32 + 5]).toBe(2)

    // Corner-handle explicit targetWidth/targetHeight + flipH + 90° rotation test
    const tfCustom = computeTransformedSelectionContent({
      contentBuffer: extracted.contentBuffer,
      contentOriginX: 2,
      contentOriginY: 2,
      contentWidth: 4,
      contentHeight: 4,
      targetWidth: 8,
      targetHeight: 6,
      anchorOriginX: 2,
      anchorOriginY: 2,
      flipH: true,
    })
    expect(tfCustom.dstWidth).toBe(8)
    expect(tfCustom.dstHeight).toBe(6)
    expect(tfCustom.originX).toBe(2)
    // Because flipH=true, left columns become color index 2 and right columns become color index 1
    expect(tfCustom.scaledBuffer[0]).toBe(2)
    expect(tfCustom.scaledBuffer[7]).toBe(1)

    // computeScaledSelectionPlacement at 133% turns 3x3 drawn pixels inside a larger selection into 4x4
    const wsLarge = selectWorldRectangleMask({ x: 0, y: 0 }, { x: 9, y: 9 })
    const raw10 = createPixelBuffer(10, 10)
    for (let y = 2; y <= 4; y++) {
      for (let x = 2; x <= 4; x++) {
        raw10[y * 10 + x] = 5
      }
    }
    const placement133 = computeScaledSelectionPlacement(raw10, wsLarge, 1.33, 0, 0)
    expect(placement133.dstWidth).toBe(4)
    expect(placement133.dstHeight).toBe(4)

    // ActiveMoveBar UI: shows drawn-pixel dimensions (3×3→4×4px), handle-resize toggle, and empty-selection guard
    let latestScale = 100
    let handleToggled = false
    const { unmount: unmountMove } = render(
      <I18nContext.Provider value={jaCtx}>
        <ActiveMoveBar
          moveSession={{
            mode: 'selection',
            layerId: 'l1',
            layerIds: ['l1'],
            initialLayerOffsets: {},
            dx: 0,
            dy: 0,
            scalePercent: 133,
            hasDrawnPixels: true,
            contentBuffer: new Uint8Array(9).fill(1),
            contentWidth: 3,
            contentHeight: 3,
            contentOriginX: 4,
            contentOriginY: 4,
            handleResizeEnabled: false,
            aspectLock: true,
            initialMask: null,
            initialWorldSelection: selectWorldRectangleMask({ x: 0, y: 0 }, { x: 15, y: 15 }),
            clearedLayer: null,
            extractedBuffer: new Uint8Array(256),
            extractedWidth: 16,
            extractedHeight: 16,
            extractedOriginX: 0,
            extractedOriginY: 0,
            initialLayerOffsetX: 0,
            initialLayerOffsetY: 0,
          }}
          onMoveStep={() => {}}
          onChangeSelectionScale={(pct) => {
            latestScale = pct
          }}
          onToggleHandleResize={() => {
            handleToggled = true
          }}
          onCommit={() => {}}
          onCancel={() => {}}
        />
      </I18nContext.Provider>
    )
    expect(screen.getByTestId('selection-scale-slider-row')).toBeTruthy()
    // Readout reflects the 3x3 DRAWN CONTENT (-> 4x4px), NOT the 16x16 outer selection box!
    expect(screen.getByTestId('selection-scale-readout').textContent).toContain('133% (3×3→4×4px)')
    fireEvent.click(screen.getByTestId('selection-scale-preset-150'))
    expect(latestScale).toBe(150)
    fireEvent.click(screen.getByTestId('selection-handle-resize-toggle'))
    expect(handleToggled).toBe(true)
    unmountMove()

    // Empty-selection guard UI test (when user selected transparent background)
    let invertedCalled = false
    const { unmount: unmountEmptyMove } = render(
      <I18nContext.Provider value={jaCtx}>
        <ActiveMoveBar
          moveSession={{
            mode: 'selection',
            layerId: 'l1',
            layerIds: ['l1'],
            initialLayerOffsets: {},
            dx: 0,
            dy: 0,
            scalePercent: 100,
            hasDrawnPixels: false,
            contentBuffer: null,
            contentWidth: 0,
            contentHeight: 0,
            initialMask: null,
            initialWorldSelection: emptyWs,
            clearedLayer: null,
            extractedBuffer: createPixelBuffer(11, 11),
            extractedWidth: 11,
            extractedHeight: 11,
            extractedOriginX: 10,
            extractedOriginY: 10,
            initialLayerOffsetX: 0,
            initialLayerOffsetY: 0,
          }}
          onMoveStep={() => {}}
          onChangeSelectionScale={() => {}}
          onInvertSelectionToTransform={() => {
            invertedCalled = true
          }}
          onCommit={() => {}}
          onCancel={() => {}}
        />
      </I18nContext.Provider>
    )
    expect(screen.getByTestId('selection-no-drawn-pixels-hint')).toBeTruthy()
    fireEvent.click(screen.getByTestId('selection-invert-to-transform-btn'))
    expect(invertedCalled).toBe(true)
    unmountEmptyMove()

    // Full Editor UI test: Select tool options expose PixelSlider + preset buttons + Apply button
    render(<App />)
    fireEvent.click(await screen.findByTestId('new-artwork-btn'))
    fireEvent.click(await screen.findByTestId('confirm-create-artwork-btn'))

    const selectToolBtn = await screen.findByTestId('tool-select')
    fireEvent.click(selectToolBtn)
    fireEvent.click(selectToolBtn) // second click opens ToolDetailPopover

    expect(await screen.findByTestId('select-scale-controls')).toBeTruthy()
    expect(screen.getByTestId('select-scale-slider')).toBeTruthy()
    expect(screen.getByTestId('select-scale-apply-btn')).toBeTruthy()
    fireEvent.click(screen.getByTestId('select-scale-075x-btn'))
    expect(screen.getByTestId('select-scale-pct-label').textContent).toBe('75%')
  })

  it('2. Localized "書き出し中……" status keys exist and WCAG AA (>= 4.5:1) contrast holds across all 12 themes', () => {
    expect(translate('ja', 'exportingStatusLabel')).toBe('書き出し中……')
    expect(translate('en', 'exportingStatusLabel')).toBe('Exporting……')
    expect(translate('ko', 'exportingStatusLabel')).toBe('내보내는 중……')

    for (const theme of [...LIGHT_THEME_VARIANTS, ...DARK_THEME_VARIANTS]) {
      const t = theme.tokens
      expect(contrastRatio(t['--text-primary'], t['--bg-app'])).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(t['--text-secondary'], t['--bg-app'])).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(t['--accent-primary-fg'], t['--accent-primary'])).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(t['--accent-teal-fg'], t['--accent-teal'])).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(t['--accent-rose-fg'], t['--accent-rose'])).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('covers all studio languages and keeps the Japanese static fallback readable', () => {
    const html = fs.readFileSync(path.resolve('public/about/index.html'), 'utf8')
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const options = [...doc.querySelectorAll<HTMLOptionElement>('#about-language option')]
    expect(options.map((option) => option.value)).toEqual(SUPPORTED_LANGUAGE_CODES)
    const fields = [...doc.querySelectorAll<HTMLElement>('[data-copy], [data-label], [data-alt]')]
    for (const language of SUPPORTED_LANGUAGE_CODES) {
      for (const field of fields) {
        const key = field.dataset.copy ?? field.dataset.label ?? field.dataset.alt
        expect(locales[language][key!], `${language}/${key}`).toBeTruthy()
        if (language === 'ja' && field.dataset.copy) expect(field.textContent).toBe(locales.ja[key!])
      }
    }
    expect(doc.documentElement.lang).toBe('ja')
    expect(doc.querySelector('#formats')?.textContent).toContain('BMP / ICO')
    expect(selectLocale(['xx-XX', 'fr-CA', 'ja'])).toBe('fr')
    expect(selectLocale(['zh-Hant-HK'])).toBe('zh-TW')
    expect(selectLocale(['zh-Hans'])).toBe('zh-CN')
    expect(selectLocale(['xx-XX'])).toBe('en')
  })

  it('passes the saved studio language to the about page', async () => {
    await db.settings.update('app-settings', { language: 'fr' })
    try {
      render(<App />)
      await waitFor(() => {
        expect(window.localStorage.getItem('dotdot-app-language')).toBe('fr')
        const link = screen.queryByTestId('empty-gallery-about-link') ??
          screen.queryByTestId('gallery-footer-about-link')
        expect(link?.getAttribute('href')).toBe('/about/?lang=fr')
      })
    } finally {
      window.localStorage.removeItem('dotdot-app-language')
    }
  })

  it('3. SEO, OGP, Google Search Console tag, viewport lock, robots.txt, sitemap.xml, llms.txt, and /about/index.html are properly configured', async () => {
    const rootDir = path.resolve(__dirname, '../..')
    const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8')
    const robotsTxt = fs.readFileSync(path.join(rootDir, 'public/robots.txt'), 'utf8')
    const sitemapXml = fs.readFileSync(path.join(rootDir, 'public/sitemap.xml'), 'utf8')
    const llmsTxt = fs.readFileSync(path.join(rootDir, 'public/llms.txt'), 'utf8')
    const aboutHtml = fs.readFileSync(
      path.join(rootDir, 'public/about/index.html'),
      'utf8'
    )
    const ogpStat = fs.statSync(path.join(rootDir, 'public/ogp.png'))

    expect(ogpStat.size).toBeGreaterThan(10_000)

    // Google Search Console verification tag & preserved viewport lock
    expect(indexHtml).toContain(
      '<meta\n      name="google-site-verification"\n      content="ZfZxA9YOyC6cUeObJ8v8v4agmfx5stFFGRQIe4hBhWs"\n    />'
    )
    expect(indexHtml).toContain('maximum-scale=1.0, user-scalable=no')
    expect(indexHtml).toContain(
      'content="https://dotdot.shaboten.workers.dev/ogp.png"'
    )
    expect(indexHtml).toContain('name="twitter:card" content="summary_large_image"')

    // robots.txt & sitemap.xml
    expect(robotsTxt).toContain('User-agent: *')
    expect(robotsTxt).toContain('Allow: /')
    expect(robotsTxt).toContain(
      'Sitemap: https://dotdot.shaboten.workers.dev/sitemap.xml'
    )
    expect(sitemapXml).toContain('<loc>https://dotdot.shaboten.workers.dev/</loc>')
    expect(sitemapXml).toContain(
      '<loc>https://dotdot.shaboten.workers.dev/about/</loc>'
    )
    expect(sitemapXml).not.toContain('/editor')
    expect(sitemapXml).not.toContain('/project')
    expect(sitemapXml).not.toContain('/settings')

    // llms.txt & /about/index.html
    expect(llmsTxt).toContain('https://dotdot.shaboten.workers.dev/about/')
    expect(aboutHtml).toContain('dotdot')
    expect(aboutHtml).toContain('/ogp.png')
    expect(aboutHtml).toContain('href="/"')

    // Gallery and Settings contain natural links to /about/
    render(<App />)
    await waitFor(() => {
      const link =
        screen.queryByTestId('empty-gallery-about-link') ??
        screen.queryByTestId('gallery-footer-about-link')
      expect(link?.getAttribute('href')).toBe('/about/?lang=ja')
    })

    fireEvent.click(screen.getByTestId('gallery-settings-btn'))
    const settingsAbout = await screen.findByTestId('settings-about-link')
    expect(settingsAbout.getAttribute('href')).toBe('/about/?lang=ja')
  })
})

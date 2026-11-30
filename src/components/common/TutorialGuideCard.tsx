import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PixelIcon } from './PixelIcon'
import { useI18n } from '../../i18n/I18nContext'

export interface SpotlightRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Portal-rendered viewport dim overlay with exact transparent cutouts around one or more highlighted target elements!
 * - Darkens everything outside `targetSelector` (`rgba(10, 7, 16, 0.72)`) so spotlighted controls stand out unmistakably.
 * - Supports a single CSS selector OR an array of CSS selectors (e.g. Canvas + Draw Button simultaneously!).
 * - Uses `pointer-events: none` so every glowing real button / canvas remains 100% directly clickable!
 */
export function TutorialSpotlightBackdrop({
  targetSelector,
  padding = 5,
  zIndexClass = 'z-[60]',
  testId = 'tutorial-spotlight-backdrop',
}: {
  targetSelector?: string | readonly string[] | null
  padding?: number
  zIndexClass?: string
  testId?: string
}) {
  const [rects, setRects] = useState<SpotlightRect[]>([])

  const selectorKey =
    typeof targetSelector === 'string'
      ? targetSelector
      : targetSelector
        ? targetSelector.join('||')
        : ''

  useEffect(() => {
    if (!selectorKey || typeof document === 'undefined') {
      setRects([])
      return
    }

    const selectors = selectorKey.split('||').filter(Boolean)
    let rafId: number | null = null

    const updateRects = () => {
      const collected: SpotlightRect[] = []
      for (const sel of selectors) {
        const nodes = document.querySelectorAll<HTMLElement>(sel)
        let chosen: DOMRect | null = null
        for (let i = 0; i < nodes.length; i++) {
          const b = nodes[i]!.getBoundingClientRect()
          if (b.width > 0 && b.height > 0) {
            chosen = b
            break
          }
        }
        if (!chosen && nodes.length > 0) {
          chosen = nodes[0]!.getBoundingClientRect()
        }
        if (chosen) {
          collected.push({
            x: Math.max(0, Math.round(chosen.left - padding)),
            y: Math.max(0, Math.round(chosen.top - padding)),
            width: Math.max(24, Math.round(chosen.width + padding * 2)),
            height: Math.max(24, Math.round(chosen.height + padding * 2)),
          })
        }
      }

      setRects((prev) => {
        if (
          prev.length === collected.length &&
          prev.every(
            (r, idx) =>
              r.x === collected[idx]!.x &&
              r.y === collected[idx]!.y &&
              r.width === collected[idx]!.width &&
              r.height === collected[idx]!.height
          )
        ) {
          return prev
        }
        return collected
      })
    }

    updateRects()
    const timer = window.setInterval(updateRects, 180)
    const onLayout = () => {
      if (rafId !== null) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(updateRects)
    }
    window.addEventListener('resize', onLayout)
    window.addEventListener('scroll', onLayout, true)

    return () => {
      window.clearInterval(timer)
      if (rafId !== null) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onLayout)
      window.removeEventListener('scroll', onLayout, true)
    }
  }, [selectorKey, padding])

  if (!selectorKey || typeof document === 'undefined') return null

  const validRects = rects.filter((r) => r.width > 0 && r.height > 0)
  const holeSubpaths = validRects
    .map(
      (r) =>
        `M${r.x},${r.y} H${r.x + r.width} V${r.y + r.height} H${r.x} Z`
    )
    .join(' ')

  const overlayNode = (
    <div
      aria-hidden="true"
      className={`fixed inset-0 ${zIndexClass} pointer-events-none`}
      data-testid={testId}
      data-target-selector={selectorKey}
    >
      <svg
        className="w-full h-full block"
        xmlns="http://www.w3.org/2000/svg"
        shapeRendering="crispEdges"
      >
        {validRects.length > 0 ? (
          <>
            <path
              fill="rgba(10, 7, 16, 0.72)"
              fillRule="evenodd"
              d={`M0,0 H10000 V10000 H0 Z ${holeSubpaths}`}
            />
            {validRects.map((r, i) => (
              <rect
                key={i}
                x={r.x}
                y={r.y}
                width={r.width}
                height={r.height}
                fill="none"
                stroke="var(--accent-amber)"
                strokeWidth="3"
              />
            ))}
          </>
        ) : (
          <rect
            x={0}
            y={0}
            width="100%"
            height="100%"
            fill="rgba(10, 7, 16, 0.55)"
          />
        )}
      </svg>
    </div>
  )

  return createPortal(overlayNode, document.body)
}

interface TutorialGuideCardProps {
  stepNumber: number
  totalSteps: number
  title: string
  description: string
  primaryLabel?: string
  onPrimary?: () => void
  onSkip: () => void
  primaryTestId?: string
  positionClass?: string
  /** Optional CSS selector(s) to spotlight while darkening everything else */
  spotlightSelector?: string | readonly string[] | null
  spotlightPadding?: number
  spotlightZIndexClass?: string
  spotlightTestId?: string
  testId?: string
  extraBannerTestId?: string
}

/**
 * Portal-Rendered Retro Pixel-Art Onboarding Coachmark Card with Glowing Frame & Spotlight Cutout:
 * - Portaled to `document.body` at `z-[80]` so it ALWAYS renders brightly above Modals (`z-50`) and Spotlight Backdrops (`z-[60]`) —
 *   guaranteeing the explanation text is NEVER hidden behind a dialog or dimmed by the backdrop!
 * - Uses `.tutorial-guide-card-glow` stepped pixel-outline blink (zero `box-shadow`!) so both the explanation card and target buttons shine clearly.
 */
export function TutorialGuideCard({
  stepNumber,
  totalSteps,
  title,
  description,
  primaryLabel,
  onPrimary,
  onSkip,
  primaryTestId,
  positionClass = 'fixed bottom-3 right-3 left-3 sm:left-auto sm:w-[370px] z-[80] pb-safe',
  spotlightSelector,
  spotlightPadding = 5,
  spotlightZIndexClass = 'z-[60]',
  spotlightTestId,
  testId = 'tutorial-guide-card',
  extraBannerTestId,
}: TutorialGuideCardProps) {
  const { t } = useI18n()

  const cardNode = (
    <aside
      aria-live="polite"
      className={`${positionClass} pointer-events-auto`}
      data-testid={testId}
      data-tutorial-step={stepNumber}
    >
      <div
        className="pixel-panel tutorial-guide-card-glow p-3 space-y-2"
        data-testid={extraBannerTestId}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-1.5 py-0.5 bg-[var(--accent-amber)] text-[#1f1608] border-2 border-[var(--border-strong)] text-[10px] font-bold shrink-0 inline-flex items-center gap-1">
              <PixelIcon name="sparkle" size={10} />
              <span>
                {t('tutorialStepBadge')} {stepNumber}/{totalSteps}
              </span>
            </span>
            <h3
              className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate min-w-0"
              title={title}
            >
              {title}
            </h3>
          </div>

          <button
            type="button"
            onClick={onSkip}
            className="pixel-btn min-h-[26px] px-2 text-[10px] font-bold shrink-0"
            data-testid="tutorial-skip-btn"
          >
            {t('tutorialSkipBtn')}
          </button>
        </div>

        <p className="text-xs font-bold text-[var(--text-primary)] bg-[var(--bg-elevated)] border border-[var(--border-pixel)] px-2.5 py-2 leading-relaxed">
          {description}
        </p>

        {primaryLabel && onPrimary && (
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={onPrimary}
              className="pixel-btn pixel-btn-teal tutorial-spotlight-btn min-h-[36px] px-3 text-xs font-bold flex items-center gap-1.5 max-w-full overflow-hidden"
              data-testid={primaryTestId ?? 'tutorial-primary-btn'}
            >
              <PixelIcon name="sparkle" size={13} className="shrink-0" />
              <span className="truncate min-w-0">{primaryLabel}</span>
            </button>
          </div>
        )}
      </div>
    </aside>
  )

  return (
    <>
      {spotlightSelector && (
        <TutorialSpotlightBackdrop
          targetSelector={spotlightSelector}
          padding={spotlightPadding}
          zIndexClass={spotlightZIndexClass}
          testId={spotlightTestId}
        />
      )}
      {typeof document !== 'undefined'
        ? createPortal(cardNode, document.body)
        : cardNode}
    </>
  )
}

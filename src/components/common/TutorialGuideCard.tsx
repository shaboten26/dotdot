import { PixelIcon } from './PixelIcon'
import { useI18n } from '../../i18n/I18nContext'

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
  testId?: string
}

/**
 * Non-blocking Retro Pixel-Art Onboarding Coachmark Card:
 * - Never blocks underlying canvas/buttons with a full-screen backdrop so users can directly click
 *   the highlighted real UI controls (`新しく描く` -> `作成する` -> Canvas -> Menu)!
 * - Strict zero-shadow pixel aesthetic (`2px` crisp borders, `DotGothic16`, `truncate` overflow safety).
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
  positionClass = 'fixed bottom-3 right-3 left-3 sm:left-auto sm:w-[360px] z-40 pb-safe',
  testId = 'tutorial-guide-card',
}: TutorialGuideCardProps) {
  const { t } = useI18n()

  return (
    <aside
      aria-live="polite"
      className={`${positionClass} pointer-events-auto`}
      data-testid={testId}
      data-tutorial-step={stepNumber}
    >
      <div className="pixel-panel border-2 border-[var(--accent-teal)] p-3 space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="px-1.5 py-0.5 bg-[var(--accent-teal)] text-[var(--accent-teal-fg)] border border-[var(--border-strong)] text-[10px] font-bold shrink-0">
              {t('tutorialStepBadge')} {stepNumber}/{totalSteps}
            </span>
            <h3
              className="text-xs font-bold text-[var(--text-primary)] truncate min-w-0"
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

        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          {description}
        </p>

        {primaryLabel && onPrimary && (
          <div className="flex justify-end pt-0.5">
            <button
              type="button"
              onClick={onPrimary}
              className="pixel-btn pixel-btn-teal min-h-[34px] px-3 text-xs font-bold flex items-center gap-1.5 max-w-full overflow-hidden"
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
}

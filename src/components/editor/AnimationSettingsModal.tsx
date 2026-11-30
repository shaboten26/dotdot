import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { AnimationTag, LayerRuntime, PlaybackDirection } from '../../types'
import {
  getCellStateKind,
  getCelReferenceCountMap,
  type TimelineState,
} from '../../engine/animation'
import { isGroupLayer } from '../../engine/layerGroup'
import type { OnionSkinConfig } from '../../state/useEditorController'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'
import { PixelIcon } from '../common/PixelIcon'
import { PixelCheckbox } from '../common/PixelCheckbox'
import { PixelSlider } from '../common/PixelSlider'
import { PixelSelect } from '../common/PixelSelect'

const SPEED_OPTIONS = [0.5, 1, 1.5, 2] as const
const TAG_COLOR_SWATCHES = [
  '#E65A5A',
  '#4A9E5C',
  '#4B7BEC',
  '#D98B2B',
  '#9B59B6',
  '#2D98DA',
  '#E0569C',
  '#5C6B73',
] as const

interface AnimationSettingsModalProps {
  open: boolean
  onClose: () => void
  layers: readonly LayerRuntime[]
  activeLayerId: string
  timeline: TimelineState
  selectedFrameIds: readonly string[]
  playbackSpeed: number
  onionSkin: OnionSkinConfig
  onSetPlaybackDirection: (dir: PlaybackDirection) => void
  onSetLoopPlayback: (loop: boolean) => void
  onSetPlaybackSpeed: (speed: number) => void
  onSetFrameDuration: (frameId: string, durationMs: number) => void
  onSetDefaultFrameDuration: (durationMs: number) => void
  onApplyBatchDuration: (
    scope:
      | { mode: 'selected'; selectedFrameIds: readonly string[] }
      | { mode: 'all' },
    durationMs: number
  ) => void
  onUpdateOnionSkin: (patch: Partial<OnionSkinConfig>) => void
  onOpenLinkCelModal?: () => void
  onSetShowAnimationTags?: (show: boolean) => void
  onSetActiveTagId?: (tagId: string | null) => void
  onAddAnimationTag?: (tag?: Partial<Omit<AnimationTag, 'id'>>) => void
  onUpdateAnimationTag?: (
    tagId: string,
    patch: Partial<Omit<AnimationTag, 'id'>>
  ) => void
  onDeleteAnimationTag?: (tagId: string) => void
}

/**
 * Scrollable Animation Settings Modal / Mobile Bottom-Sheet (Section 3):
 * - On smartphones: opens from the bottom as a large bottom-sheet (`max-h-[88dvh]`, safe-area aware, `overscroll-contain`)
 *   so every item down to the bottom is comfortably scrollable and operable without shrinking or shifting the canvas.
 * - On PC: centered dialog (`sm:max-w-lg max-h-[88dvh]`) with sticky header, Close button, and Escape/backdrop support.
 * - Organizes animation settings into clear groups:
 *   1. Playback Mode
 *   2. Frame Durations
 *   3. Onion Skin
 *   4. Linked Cels & Timeline Info
 */
export function AnimationSettingsModal({
  open,
  onClose,
  layers,
  activeLayerId,
  timeline,
  selectedFrameIds,
  playbackSpeed,
  onionSkin,
  onSetPlaybackDirection,
  onSetLoopPlayback,
  onSetPlaybackSpeed,
  onSetFrameDuration,
  onSetDefaultFrameDuration,
  onApplyBatchDuration,
  onUpdateOnionSkin,
  onOpenLinkCelModal,
  onSetShowAnimationTags,
  onSetActiveTagId,
  onAddAnimationTag,
  onUpdateAnimationTag,
  onDeleteAnimationTag,
}: AnimationSettingsModalProps) {
  const { reducedMotion } = useApp()
  const { t } = useI18n()

  const activeFrame =
    timeline.frames.find((f) => f.id === timeline.activeFrameId) ??
    timeline.frames[0]!
  const activeFrameIdx = Math.max(
    0,
    timeline.frames.findIndex((f) => f.id === activeFrame.id)
  )

  const [batchMsInput, setBatchMsInput] = useState<number>(
    activeFrame?.durationMs ?? 100
  )

  useEffect(() => {
    if (open && activeFrame) {
      setBatchMsInput(activeFrame.durationMs)
    }
  }, [open, activeFrame?.id, activeFrame?.durationMs])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const celStats = useMemo(() => {
    const refMap = getCelReferenceCountMap(timeline.cels)
    let emptyCount = 0
    let independentCount = 0
    let linkedCount = 0
    for (const layer of layers) {
      if (isGroupLayer(layer)) continue
      for (const frame of timeline.frames) {
        const kind = getCellStateKind(
          timeline.cels,
          timeline.celBuffers,
          layer.id,
          frame.id,
          refMap
        )
        if (kind === 'empty') emptyCount++
        else if (kind === 'linked') linkedCount++
        else independentCount++
      }
    }
    const activeKind = getCellStateKind(
      timeline.cels,
      timeline.celBuffers,
      activeLayerId,
      activeFrame.id,
      refMap
    )
    return { emptyCount, independentCount, linkedCount, activeKind }
  }, [timeline.cels, timeline.celBuffers, timeline.frames, layers, activeLayerId, activeFrame.id])

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('animModalTitle')}
          data-testid="timeline-settings-popover"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.16, ease: 'easeOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55"
          />
          <motion.div
            initial={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 0, y: 28, scale: 0.97 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: 18, scale: 0.98 }
            }
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 460, damping: 34, mass: 0.85 }
            }
            className="relative z-10 w-full sm:max-w-lg max-h-[88dvh] flex flex-col pixel-panel overflow-hidden"
            data-testid="animation-settings-modal-panel"
          >
            {/* Sticky Header */}
            <div className="flex items-center justify-between px-3.5 py-2.5 bg-[var(--bg-elevated)] border-b-2 border-[var(--border-pixel)] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <PixelIcon
                  name="film"
                  size={15}
                  className="text-[var(--accent-primary)] shrink-0"
                />
                <h2 className="text-sm font-bold tracking-wide truncate text-[var(--text-primary)]">
                  {t('animModalTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('close')}
                className="pixel-btn min-w-[38px] min-h-[38px] flex items-center justify-center"
                data-testid="close-animation-settings-btn"
              >
                <PixelIcon name="close" size={16} />
              </button>
            </div>

            {/* Scrollable Body (`overscroll-contain` + iOS safe-area bottom padding) */}
            <div
              className="p-3.5 space-y-3.5 overflow-y-auto overscroll-contain flex-1 min-h-0 text-xs"
              style={{
                paddingBottom: 'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
              }}
              data-testid="animation-settings-scroll-body"
            >
              {/* Group 1: Playback Mode */}
              <section className="pixel-card p-3 space-y-2.5">
                <div className="font-bold text-[var(--accent-primary)] flex items-center gap-1.5">
                  <PixelIcon name="play" size={12} />
                  <span>{t('animGroupPlayback')}</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'forward', label: t('dirForward') },
                      { id: 'reverse', label: t('dirReverse') },
                      { id: 'pingpong', label: t('dirPingpong') },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onSetPlaybackDirection(opt.id)}
                      className={`min-h-[36px] px-2 text-xs font-bold ${
                        timeline.playbackDirection === opt.id
                          ? 'pixel-btn pixel-btn-active'
                          : 'pixel-btn'
                      }`}
                      data-testid={`timeline-dir-${opt.id}-btn`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSetLoopPlayback(!timeline.loopPlayback)}
                    className={`min-h-[36px] px-3 text-xs font-bold flex-1 min-w-[120px] ${
                      timeline.loopPlayback
                        ? 'pixel-btn pixel-btn-active'
                        : 'pixel-btn'
                    }`}
                    data-testid="timeline-loop-btn"
                  >
                    {timeline.loopPlayback
                      ? t('loopPlaybackLabel')
                      : t('oncePlaybackLabel')}
                  </button>

                  <div className="flex items-center gap-1">
                    {SPEED_OPTIONS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => onSetPlaybackSpeed(sp)}
                        className={`min-h-[36px] px-2.5 text-xs font-mono font-bold ${
                          playbackSpeed === sp
                            ? 'pixel-btn pixel-btn-active'
                            : 'pixel-btn'
                        }`}
                        data-testid={`timeline-speed-${sp}-btn`}
                      >
                        {sp}x
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              {/* Group 2: Frame Durations */}
              <section className="pixel-card p-3 space-y-2.5">
                <div className="font-bold text-[var(--accent-primary)] flex items-center gap-1.5">
                  <PixelIcon name="clock" size={12} />
                  <span>{t('animGroupTiming')}</span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[var(--text-secondary)]">
                    {t('frameDurationLabel')} (#{activeFrameIdx + 1})
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={10}
                      max={60000}
                      step={10}
                      value={activeFrame.durationMs}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isNaN(v) && v >= 10) {
                          onSetFrameDuration(activeFrame.id, v)
                        }
                      }}
                      className="w-24 min-h-[34px] px-2 text-right text-xs font-bold pixel-input"
                      data-testid="active-frame-ms-input"
                    />
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      ms
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">
                    {t('defaultFrameDurationLabel')}
                  </span>
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={10}
                      max={60000}
                      step={10}
                      value={timeline.defaultFrameDurationMs}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isNaN(v) && v >= 10) {
                          onSetDefaultFrameDuration(v)
                        }
                      }}
                      className="w-24 min-h-[34px] px-2 text-right text-xs font-bold pixel-input"
                      data-testid="default-frame-ms-input"
                    />
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      ms
                    </span>
                  </div>
                </div>

                <div className="p-2.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{t('batchDurationLabel')}</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={10}
                        max={60000}
                        step={10}
                        value={batchMsInput}
                        onChange={(e) =>
                          setBatchMsInput(
                            Math.max(10, Number(e.target.value) || 100)
                          )
                        }
                        className="w-24 min-h-[32px] px-2 text-right text-xs font-bold pixel-input"
                        data-testid="batch-ms-input"
                      />
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        ms
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onApplyBatchDuration({ mode: 'all' }, batchMsInput)
                      }}
                      className="pixel-btn pixel-btn-teal min-h-[34px] px-3 text-xs font-bold"
                      data-testid="batch-apply-all-btn"
                    >
                      {t('applyAllFramesBtn')}
                    </button>
                    {selectedFrameIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyBatchDuration(
                            {
                              mode: 'selected',
                              selectedFrameIds,
                            },
                            batchMsInput
                          )
                        }}
                        className="pixel-btn min-h-[34px] px-3 text-xs font-bold"
                        data-testid="batch-apply-selected-btn"
                      >
                        {t('applySelectedFramesBtn')} ({selectedFrameIds.length})
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* Group 3: Onion Skin */}
              <section
                className="pixel-card p-3 space-y-2.5"
                data-testid="onion-skin-popover"
              >
                <div className="font-bold text-[var(--accent-primary)] flex items-center gap-1.5">
                  <PixelIcon name="onion" size={12} />
                  <span>{t('animGroupOnion')}</span>
                </div>

                <PixelCheckbox
                  checked={onionSkin.enabled}
                  onChange={(v) => onUpdateOnionSkin({ enabled: v })}
                  label={t('onionSkinLabel')}
                  testId="onion-enabled-checkbox"
                />

                {onionSkin.enabled && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <PixelCheckbox
                        checked={onionSkin.showPrev}
                        onChange={(v) => onUpdateOnionSkin({ showPrev: v })}
                        label={t('onionPrevLabel')}
                      />
                      <PixelCheckbox
                        checked={onionSkin.showNext}
                        onChange={(v) => onUpdateOnionSkin({ showNext: v })}
                        label={t('onionNextLabel')}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="w-14 shrink-0 text-[11px] font-bold">
                        {t('onionCountLabel')}
                      </span>
                      {[1, 2, 3].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() =>
                            onUpdateOnionSkin({ prevCount: n, nextCount: n })
                          }
                          className={`min-h-[32px] px-2.5 text-xs font-bold ${
                            onionSkin.prevCount === n
                              ? 'pixel-btn pixel-btn-active'
                              : 'pixel-btn'
                          }`}
                        >
                          ±{n}
                        </button>
                      ))}
                    </div>
                    <div className="space-y-1">
                      <span className="text-[11px]">
                        {t('onionOpacityLabel')}:{' '}
                        <strong>{onionSkin.opacity}%</strong>
                      </span>
                      <PixelSlider
                        min={10}
                        max={80}
                        step={5}
                        value={onionSkin.opacity}
                        unit="%"
                        ariaLabel={t('onionOpacityLabel')}
                        onChange={(v) => onUpdateOnionSkin({ opacity: v })}
                      />
                    </div>
                  </div>
                )}
              </section>

              {/* Group 4: Animation Tags (Toggle ON/OFF from Timeline Settings + CRUD) */}
              <section
                className="pixel-card p-3 space-y-2.5"
                data-testid="anim-settings-tags-group"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="font-bold text-[var(--accent-primary)] flex items-center gap-1.5">
                    <PixelIcon name="tag" size={12} />
                    <span>アニメーションタグ</span>
                  </div>
                  {onAddAnimationTag && (
                    <button
                      type="button"
                      onClick={() => onAddAnimationTag()}
                      className="pixel-btn pixel-btn-teal min-h-[32px] px-2.5 text-[11px] font-bold flex items-center gap-1"
                      data-testid="add-animation-tag-btn"
                    >
                      <PixelIcon name="plus" size={11} />
                      <span>+ タグ追加</span>
                    </button>
                  )}
                </div>

                {onSetShowAnimationTags && (
                  <PixelCheckbox
                    checked={Boolean(timeline.showAnimationTags)}
                    onChange={(v) => onSetShowAnimationTags(v)}
                    label="タイムラインにアニメーションタグを表示"
                    testId="show-animation-tags-checkbox"
                  />
                )}

                {(timeline.tags?.length ?? 0) === 0 ? (
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    タグはまだありません。「+ タグ追加」や Aseprite 読み込みで設定できます。
                  </p>
                ) : (
                  <div className="space-y-2">
                    {(timeline.tags ?? []).map((tag) => {
                      const isTagActive = timeline.activeTagId === tag.id
                      const dirOptions = [
                        { value: 'forward' as const, label: t('dirForward') },
                        { value: 'reverse' as const, label: t('dirReverse') },
                        { value: 'pingpong' as const, label: t('dirPingpong') },
                      ]
                      return (
                        <div
                          key={tag.id}
                          className={`p-2 border-2 space-y-2 ${
                            isTagActive
                              ? 'bg-[var(--bg-panel)] border-[var(--accent-primary)]'
                              : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
                          }`}
                          data-testid={`anim-tag-editor-${tag.id}`}
                        >
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-3.5 h-3.5 border border-[var(--border-strong)] shrink-0"
                              style={{ backgroundColor: tag.color }}
                            />
                            <input
                              type="text"
                              value={tag.name}
                              onChange={(e) =>
                                onUpdateAnimationTag?.(tag.id, {
                                  name: e.target.value,
                                })
                              }
                              className="flex-1 min-w-0 min-h-[32px] px-2 text-xs font-bold pixel-input"
                              placeholder="Tag"
                              data-testid={`anim-tag-name-input-${tag.id}`}
                            />
                            {onSetActiveTagId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onSetActiveTagId(isTagActive ? null : tag.id)
                                }
                                className={`min-h-[32px] px-2 text-[11px] font-bold ${
                                  isTagActive
                                    ? 'pixel-btn pixel-btn-active'
                                    : 'pixel-btn'
                                }`}
                                data-testid={`anim-tag-select-btn-${tag.id}`}
                              >
                                {isTagActive ? '範囲再生中' : '範囲再生'}
                              </button>
                            )}
                            {onDeleteAnimationTag && (
                              <button
                                type="button"
                                onClick={() => onDeleteAnimationTag(tag.id)}
                                className="pixel-btn pixel-btn-danger min-w-[32px] min-h-[32px] flex items-center justify-center"
                                aria-label="タグを削除"
                                data-testid={`anim-tag-delete-btn-${tag.id}`}
                              >
                                <PixelIcon name="trash" size={12} />
                              </button>
                            )}
                          </div>

                          <div className="space-y-2 pt-0.5">
                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[var(--text-secondary)] font-bold">
                                  開始フレーム
                                </span>
                                <span
                                  className="font-mono font-bold text-[var(--text-primary)]"
                                  data-testid={`anim-tag-from-value-${tag.id}`}
                                >
                                  #{tag.fromFrame + 1} / {timeline.frames.length}
                                </span>
                              </div>
                              <PixelSlider
                                min={1}
                                max={Math.max(1, timeline.frames.length)}
                                step={1}
                                value={tag.fromFrame + 1}
                                ariaLabel="開始フレーム"
                                onChange={(val) =>
                                  onUpdateAnimationTag?.(tag.id, {
                                    fromFrame: val - 1,
                                  })
                                }
                                testId={`anim-tag-from-slider-${tag.id}`}
                              />
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="text-[var(--text-secondary)] font-bold">
                                  終了フレーム
                                </span>
                                <span
                                  className="font-mono font-bold text-[var(--text-primary)]"
                                  data-testid={`anim-tag-to-value-${tag.id}`}
                                >
                                  #{tag.toFrame + 1} / {timeline.frames.length}
                                </span>
                              </div>
                              <PixelSlider
                                min={1}
                                max={Math.max(1, timeline.frames.length)}
                                step={1}
                                value={tag.toFrame + 1}
                                ariaLabel="終了フレーム"
                                onChange={(val) =>
                                  onUpdateAnimationTag?.(tag.id, {
                                    toFrame: val - 1,
                                  })
                                }
                                testId={`anim-tag-to-slider-${tag.id}`}
                              />
                            </div>

                            <div className="space-y-1">
                              <span className="block text-[11px] font-bold text-[var(--text-secondary)]">
                                再生方向
                              </span>
                              <PixelSelect<PlaybackDirection>
                                value={tag.direction}
                                options={dirOptions}
                                onChange={(dir) =>
                                  onUpdateAnimationTag?.(tag.id, {
                                    direction: dir,
                                  })
                                }
                                ariaLabel="タグ再生方向"
                                className="w-full"
                              />
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1">
                            {TAG_COLOR_SWATCHES.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() =>
                                  onUpdateAnimationTag?.(tag.id, { color: hex })
                                }
                                className={`w-5 h-5 border-2 ${
                                  tag.color.toUpperCase() === hex.toUpperCase()
                                    ? 'border-[var(--text-primary)] scale-110'
                                    : 'border-[var(--border-subtle)]'
                                }`}
                                style={{ backgroundColor: hex }}
                                aria-label={`Tag color ${hex}`}
                              />
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              {/* Group 5: Linked Cels & Timeline Info */}
              <section
                className="pixel-card p-3 space-y-2"
                data-testid="anim-settings-link-timeline-group"
              >
                <div className="font-bold text-[var(--accent-primary)] flex items-center gap-1.5">
                  <PixelIcon name="link" size={12} />
                  <span>{t('animGroupLinkTimeline')}</span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                  <div className="p-1.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-secondary)]">
                      {t('celIndependentLabel')}
                    </div>
                    <div className="font-mono font-bold text-sm inline-flex items-center justify-center gap-1">
                      <PixelIcon name="celDot" size={11} />
                      <span>{celStats.independentCount}</span>
                    </div>
                  </div>
                  <div className="p-1.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-secondary)]">
                      {t('celLinkedLabel')}
                    </div>
                    <div className="font-mono font-bold text-sm text-[var(--accent-teal)] inline-flex items-center justify-center gap-1">
                      <PixelIcon name="celDiamond" size={11} />
                      <span>{celStats.linkedCount}</span>
                    </div>
                  </div>
                  <div className="p-1.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="text-[var(--text-secondary)]">
                      {t('celEmptyLabel')}
                    </div>
                    <div className="font-mono font-bold text-sm text-[var(--text-secondary)] inline-flex items-center justify-center gap-1">
                      <PixelIcon name="celEmpty" size={11} />
                      <span>{celStats.emptyCount}</span>
                    </div>
                  </div>
                </div>

                {onOpenLinkCelModal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onOpenLinkCelModal()
                    }}
                    className="pixel-btn pixel-btn-teal w-full min-h-[36px] px-3 text-xs font-bold flex items-center justify-center gap-1.5"
                    data-testid="anim-settings-open-link-cel-btn"
                  >
                    <PixelIcon name="link" size={13} />
                    <span>
                      {celStats.activeKind === 'linked'
                        ? t('changeLinkTargetBtn')
                        : t('changeToLinkedCelBtn')}
                    </span>
                  </button>
                )}
              </section>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  )
}

import React, { useEffect, useRef, useState } from 'react'
import type { PcPanelMode, PcPreviewScale } from '../../types'
import { toGrayscaleRgbaBuffer } from '../../engine/color'
import { getCheckerboardStyle } from '../common/PixelThumbnail'
import { PixelIcon, type PixelIconName } from '../common/PixelIcon'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'

interface PcDockablePanelProps {
  panelId: 'layers' | 'preview'
  title: string
  icon: PixelIconName
  mode: PcPanelMode
  floatX: number
  floatY: number
  width: number
  containerRef: React.RefObject<HTMLElement | null>
  onChangeMode: (nextMode: PcPanelMode) => void
  onChangeFloatPos: (nextX: number, nextY: number) => void
  onChangeWidth?: (nextWidth: number) => void
  minWidth?: number
  maxWidth?: number
  headerExtra?: React.ReactNode
  children: React.ReactNode
  testId: string
}

/**
 * PC Workspace Dockable & Draggable Floating Panel:
 * - Supports `dock-left`, `dock-right`, `floating` (freely draggable anywhere inside the editor workspace), and `hidden`.
 * - In `floating` mode, dragging the header moves the panel smoothly with PointerCapture and clamps within workspace bounds;
 *   dragging the bottom-right corner handle adjusts width cleanly.
 * - In `dock-left` / `dock-right` mode, renders as a crisp 2px pixel-bordered sidebar column with an inner resize edge.
 */
export function PcDockablePanel({
  title,
  icon,
  mode,
  floatX,
  floatY,
  width,
  containerRef,
  onChangeMode,
  onChangeFloatPos,
  onChangeWidth,
  minWidth = 200,
  maxWidth = 420,
  headerExtra,
  children,
  testId,
}: PcDockablePanelProps) {
  const { t } = useI18n()

  const [livePos, setLivePos] = useState<{ x: number; y: number }>({
    x: floatX,
    y: floatY,
  })
  const [liveWidth, setLiveWidth] = useState<number>(width)

  useEffect(() => {
    setLivePos({ x: floatX, y: floatY })
  }, [floatX, floatY])

  useEffect(() => {
    setLiveWidth(width)
  }, [width])

  const dragRef = useRef<{
    startClientX: number
    startClientY: number
    origX: number
    origY: number
  } | null>(null)

  const resizeRef = useRef<{
    startClientX: number
    origWidth: number
    direction: 1 | -1
  } | null>(null)

  if (mode === 'hidden') return null

  const clampFloatCoords = (rawX: number, rawY: number) => {
    const container = containerRef.current
    if (!container) {
      return {
        x: Math.max(0, Math.round(rawX)),
        y: Math.max(0, Math.round(rawY)),
      }
    }
    const rect = container.getBoundingClientRect()
    const maxX = Math.max(0, rect.width - Math.min(liveWidth, rect.width) - 4)
    const maxY = Math.max(0, rect.height - 48)
    return {
      x: Math.max(0, Math.min(Math.round(maxX), Math.round(rawX))),
      y: Math.max(0, Math.min(Math.round(maxY), Math.round(rawY))),
    }
  }

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (mode !== 'floating') return
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    dragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: livePos.x,
      origY: livePos.y,
    }
  }

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current
    if (!st) return
    e.preventDefault()
    const dx = e.clientX - st.startClientX
    const dy = e.clientY - st.startClientY
    setLivePos(clampFloatCoords(st.origX + dx, st.origY + dy))
  }

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragRef.current
    if (!st) return
    dragRef.current = null
    const dx = e.clientX - st.startClientX
    const dy = e.clientY - st.startClientY
    const clamped = clampFloatCoords(st.origX + dx, st.origY + dy)
    setLivePos(clamped)
    onChangeFloatPos(clamped.x, clamped.y)
  }

  const startResize = (
    e: React.PointerEvent<HTMLDivElement>,
    direction: 1 | -1
  ) => {
    if (!onChangeWidth) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture?.(e.pointerId)
    resizeRef.current = {
      startClientX: e.clientX,
      origWidth: liveWidth,
      direction,
    }
  }

  const moveResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = resizeRef.current
    if (!st) return
    e.preventDefault()
    const delta = (e.clientX - st.startClientX) * st.direction
    const nextW = Math.max(
      minWidth,
      Math.min(maxWidth, Math.round(st.origWidth + delta))
    )
    setLiveWidth(nextW)
  }

  const endResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = resizeRef.current
    if (!st) return
    resizeRef.current = null
    const delta = (e.clientX - st.startClientX) * st.direction
    const nextW = Math.max(
      minWidth,
      Math.min(maxWidth, Math.round(st.origWidth + delta))
    )
    setLiveWidth(nextW)
    onChangeWidth?.(nextW)
  }

  const modeButtons: ReadonlyArray<{
    target: Exclude<PcPanelMode, 'hidden'>
    label: string
    shortLabel: string
  }> = [
    {
      target: 'dock-left',
      label: t('pcDockLeftBtn'),
      shortLabel: '◀',
    },
    {
      target: 'floating',
      label: t('pcFloatPanelBtn'),
      shortLabel: '❏',
    },
    {
      target: 'dock-right',
      label: t('pcDockRightBtn'),
      shortLabel: '▶',
    },
  ]

  const headerNode = (
    <div
      onPointerDown={handleHeaderPointerDown}
      onPointerMove={handleHeaderPointerMove}
      onPointerUp={handleHeaderPointerUp}
      onPointerCancel={handleHeaderPointerUp}
      className={`flex items-center justify-between gap-1.5 px-2 py-1.5 bg-[var(--bg-elevated)] border-b-2 border-[var(--border-pixel)] shrink-0 select-none ${
        mode === 'floating' ? 'cursor-move' : ''
      }`}
      data-testid={`${testId}-header`}
    >
      <div className="flex items-center gap-1.5 min-w-0">
        {mode === 'floating' && (
          <PixelIcon
            name="drag"
            size={12}
            className="text-[var(--text-secondary)] shrink-0"
          />
        )}
        <PixelIcon
          name={icon}
          size={13}
          className="text-[var(--accent-primary)] shrink-0"
        />
        <span className="text-xs font-bold truncate text-[var(--text-primary)]">
          {title}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {headerExtra}

        <div
          className="flex items-center border border-[var(--border-pixel)] bg-[var(--bg-surface)]"
          role="group"
          aria-label={t('pcPanelPositionLabel')}
        >
          {modeButtons.map((b) => {
            const active = mode === b.target
            return (
              <button
                key={b.target}
                type="button"
                onClick={() => onChangeMode(b.target)}
                aria-pressed={active}
                title={b.label}
                aria-label={b.label}
                className={`min-w-[22px] min-h-[22px] px-1 text-[10px] font-bold flex items-center justify-center cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
                data-testid={`${testId}-mode-${b.target}`}
              >
                {b.shortLabel}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          onClick={() => onChangeMode('hidden')}
          title={t('close')}
          aria-label={t('close')}
          className="pixel-btn min-w-[24px] min-h-[24px] flex items-center justify-center"
          data-testid={`${testId}-close-btn`}
        >
          <PixelIcon name="close" size={11} />
        </button>
      </div>
    </div>
  )

  if (mode === 'floating') {
    return (
      <aside
        style={{
          left: `${livePos.x}px`,
          top: `${livePos.y}px`,
          width: `${liveWidth}px`,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute z-25 max-h-[calc(100%-16px)] flex flex-col pixel-panel overflow-hidden"
        data-testid={testId}
        data-panel-mode="floating"
      >
        {headerNode}
        <div className="p-2 flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain">
          {children}
        </div>
        {onChangeWidth && (
          <div
            onPointerDown={(e) => startResize(e, 1)}
            onPointerMove={moveResize}
            onPointerUp={endResize}
            onPointerCancel={endResize}
            title={t('pcResizePanelHint')}
            className="absolute right-0 bottom-0 w-3.5 h-3.5 cursor-ew-resize bg-[var(--bg-elevated)] border-t border-l border-[var(--border-pixel)]"
            data-testid={`${testId}-resize-handle`}
          />
        )}
      </aside>
    )
  }

  return (
    <aside
      style={{ width: `${liveWidth}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      className={`relative shrink-0 h-full min-h-0 flex flex-col bg-[var(--bg-surface)] overflow-hidden z-15 ${
        mode === 'dock-left'
          ? 'border-r-2 border-[var(--border-pixel)]'
          : 'border-l-2 border-[var(--border-pixel)]'
      }`}
      data-testid={testId}
      data-panel-mode={mode}
    >
      {headerNode}
      <div className="p-2 flex-1 min-h-0 flex flex-col overflow-y-auto overscroll-contain">
        {children}
      </div>
      {onChangeWidth && (
        <div
          onPointerDown={(e) =>
            startResize(e, mode === 'dock-left' ? 1 : -1)
          }
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          title={t('pcResizePanelHint')}
          className={`absolute top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-[var(--accent-primary)]/40 ${
            mode === 'dock-left' ? 'right-0' : 'left-0'
          }`}
          data-testid={`${testId}-resize-handle`}
        />
      )}
    </aside>
  )
}

interface PcLivePreviewContentProps {
  canvasWidth: number
  canvasHeight: number
  compositedBuffer: Uint8ClampedArray | null
  checkerDark?: boolean
  previewFlipX?: boolean
  previewFlipY?: boolean
  grayscalePreview?: boolean
  scale: PcPreviewScale
  onChangeScale: (next: PcPreviewScale) => void
  isPlaying?: boolean
  frameCount?: number
  activeFrameNumber?: number
  onTogglePlay?: () => void
}

/**
 * Real-Time Artwork Preview Widget for PC Workspace:
 * - Renders `compositedBuffer` immediately at `fit`, `1x`, `2x`, or `4x` nearest-neighbor pixel scale
 * - Reflects live drawing strokes, animation playback frames, non-destructive flip, and grayscale preview
 */
export function PcLivePreviewContent({
  canvasWidth,
  canvasHeight,
  compositedBuffer,
  checkerDark = false,
  previewFlipX = false,
  previewFlipY = false,
  grayscalePreview = false,
  scale,
  onChangeScale,
  isPlaying = false,
  frameCount = 1,
  activeFrameNumber = 1,
  onTogglePlay,
}: PcLivePreviewContentProps) {
  const { updateSettings } = useApp()
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const el = canvasRef.current
    if (!el || !compositedBuffer || canvasWidth <= 0 || canvasHeight <= 0) return

    if (el.width !== canvasWidth || el.height !== canvasHeight) {
      el.width = canvasWidth
      el.height = canvasHeight
    }

    const ctx = el.getContext('2d')
    if (!ctx) return
    ctx.imageSmoothingEnabled = false

    const rgba: Uint8ClampedArray<ArrayBuffer> = grayscalePreview
      ? toGrayscaleRgbaBuffer(compositedBuffer)
      : new Uint8ClampedArray(compositedBuffer)

    const imgData = new ImageData(rgba, canvasWidth, canvasHeight)
    ctx.clearRect(0, 0, canvasWidth, canvasHeight)
    ctx.putImageData(imgData, 0, 0)
  }, [compositedBuffer, canvasWidth, canvasHeight, grayscalePreview])

  const numericMultiplier =
    scale === '1x' ? 1 : scale === '2x' ? 2 : scale === '4x' ? 4 : null

  const flipTransform =
    previewFlipX || previewFlipY
      ? `scale(${previewFlipX ? -1 : 1}, ${previewFlipY ? -1 : 1})`
      : undefined

  return (
    <div className="space-y-2" data-testid="pc-live-preview-content">
      {/* Top Toolbar: Zoom Presets + Quick Grayscale + Animation Play */}
      <div className="flex flex-wrap items-center justify-between gap-1">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'fit', label: 'FIT' },
              { id: '1x', label: '1x' },
              { id: '2x', label: '2x' },
              { id: '4x', label: '4x' },
            ] as ReadonlyArray<{ id: PcPreviewScale; label: string }>
          ).map((opt) => {
            const active = scale === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeScale(opt.id)}
                aria-pressed={active}
                className={`min-h-[24px] px-1.5 text-[10px] font-bold ${
                  active ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
                }`}
                data-testid={`pc-preview-scale-${opt.id}`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              void updateSettings({ grayscalePreview: !grayscalePreview })
            }
            aria-pressed={grayscalePreview}
            title={t('grayscalePreviewToggleBtn')}
            className={`min-h-[24px] px-1.5 text-[10px] font-bold flex items-center gap-1 ${
              grayscalePreview ? 'pixel-btn pixel-btn-teal' : 'pixel-btn'
            }`}
            data-testid="pc-preview-grayscale-btn"
          >
            <span className="inline-flex shrink-0">
              <span className="w-1.5 h-2.5 bg-[#1e1b29] border border-[var(--border-strong)]" />
              <span className="w-1.5 h-2.5 bg-[#e6e2ee] border-y border-r border-[var(--border-strong)]" />
            </span>
            <span>{t('grayscalePreviewActiveBadge')}</span>
          </button>

          {frameCount >= 2 && onTogglePlay && (
            <button
              type="button"
              onClick={onTogglePlay}
              aria-pressed={isPlaying}
              className={`min-h-[24px] px-1.5 text-[10px] font-bold flex items-center gap-1 ${
                isPlaying ? 'pixel-btn pixel-btn-teal' : 'pixel-btn'
              }`}
              data-testid="pc-preview-play-btn"
            >
              <PixelIcon name={isPlaying ? 'pause' : 'play'} size={10} />
              <span>
                {activeFrameNumber}/{frameCount}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Crisp Nearest-Neighbor Artwork Canvas */}
      <div
        style={getCheckerboardStyle(checkerDark, 10)}
        className="w-full min-h-[136px] max-h-[260px] border-2 border-[var(--border-pixel)] flex items-center justify-center p-2 overflow-auto"
        data-testid="pc-live-preview-stage"
      >
        <canvas
          ref={canvasRef}
          style={
            numericMultiplier !== null
              ? {
                  width: `${canvasWidth * numericMultiplier}px`,
                  height: `${canvasHeight * numericMultiplier}px`,
                  transform: flipTransform,
                }
              : {
                  aspectRatio: `${canvasWidth} / ${canvasHeight}`,
                  transform: flipTransform,
                }
          }
          className={
            numericMultiplier !== null
              ? 'pixelated block shrink-0 border border-[var(--border-subtle)] pointer-events-none'
              : 'w-full max-h-[220px] object-contain pixelated block border border-[var(--border-subtle)] pointer-events-none'
          }
          data-testid="pc-live-preview-canvas"
        />
      </div>

      <div className="flex items-center justify-between text-[10px] text-[var(--text-secondary)]">
        <span>
          {canvasWidth}×{canvasHeight}px
        </span>
        <span>
          {scale === 'fit'
            ? t('pcPreviewScaleFitLabel')
            : `${canvasWidth * (numericMultiplier ?? 1)}×${
                canvasHeight * (numericMultiplier ?? 1)
              }px`}
        </span>
      </div>
    </div>
  )
}

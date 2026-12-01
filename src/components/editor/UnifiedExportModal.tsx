import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  AnimationTag,
  CelBufferRuntime,
  CelMap,
  FrameMeta,
  LayerMeta,
  LayerRuntime,
  PlaybackDirection,
  ProjectPalette,
} from '../../types'
import {
  compositeLayers,
  exportCompositePngBytes,
  getDefaultExportScale,
  getExportScaleOptions,
  upscaleNearestNeighbor,
} from '../../engine/compositor'
import {
  exportTimelineAnimatedGif,
  type GifAlphaMode,
} from '../../engine/gifEncoder'
import {
  buildOrderedCompositeFrames1x,
  encodeAsepriteBytes,
  encodeDotdotFileFromRuntime,
  encodeFramesToAnimatedSvg,
  encodeFramesToApngBytes,
  encodeFramesToMp4Blob,
  encodeFramesToWebmBlob,
  encodeLayersToPsdBytes,
  encodeNumberedPngFramesZip,
  encodeRgba1xToIco,
  encodeRgbaToBmp32,
  encodeRgbaToCrispSvg,
  encodeRgbaViaCanvasMime,
  exportDotdotFileFromDb,
  generateSpriteSheet,
  type AnimationExportFormat,
  type SpriteSheetLayout,
  type StillExportFormat,
} from '../../engine/multiFormatExport'
import { getBrowserVideoExportSupport } from '../../engine/videoExport'
import { Modal } from '../common/Modal'
import { PixelIcon } from '../common/PixelIcon'
import { PixelSelect } from '../common/PixelSelect'
import { PixelCheckbox } from '../common/PixelCheckbox'
import { getCheckerboardStyle } from '../common/PixelThumbnail'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'

export type UnifiedExportMode = 'still' | 'animation' | 'current-frame'

export interface UnifiedExportModalProps {
  open: boolean
  mode: UnifiedExportMode
  projectId?: string
  projectName: string
  width: number
  height: number
  palette: ProjectPalette
  layers: readonly LayerRuntime[]
  layerMetas?: readonly LayerMeta[]
  frames?: readonly FrameMeta[]
  cels?: CelMap
  celBuffers?: Readonly<Record<string, CelBufferRuntime>>
  tags?: readonly AnimationTag[]
  activeTagId?: string | null
  activeFrameIndex?: number
  defaultDirection?: PlaybackDirection
  defaultLoop?: boolean
  checkerDark?: boolean
  onBeforeProjectExport?: () => Promise<void>
  onClose: () => void
  onDownloaded?: (format: string) => void
  onShared?: (format: string) => void
  onError?: (msg: string) => void
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 2000)
}

function yieldForUiPaint(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  return new Promise((resolve) => {
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        window.setTimeout(resolve, 0)
      })
    } else {
      window.setTimeout(resolve, 0)
    }
  })
}

function sliceFramesForTag(
  frames: readonly FrameMeta[] | undefined,
  tag: AnimationTag | null
): FrameMeta[] {
  if (!frames || frames.length === 0) return []
  if (!tag) return [...frames]
  const from = Math.max(0, Math.min(frames.length - 1, tag.fromFrame))
  const to = Math.max(from, Math.min(frames.length - 1, tag.toFrame))
  return frames.slice(from, to + 1)
}

export function UnifiedExportModal({
  open,
  mode,
  projectId,
  projectName,
  width,
  height,
  palette,
  layers,
  layerMetas,
  frames,
  cels,
  celBuffers,
  tags,
  activeTagId,
  activeFrameIndex = 0,
  defaultDirection = 'forward',
  defaultLoop = true,
  checkerDark = false,
  onBeforeProjectExport,
  onClose,
  onDownloaded,
  onShared,
  onError,
}: UnifiedExportModalProps) {
  const { t } = useI18n()
  const { settings } = useApp()

  const isAnimationMode = mode === 'animation'
  const isCurrentFrameMode = mode === 'current-frame'

  const scaleOptions = useMemo(
    () => getExportScaleOptions(width, height),
    [width, height]
  )
  const defaultScale = useMemo(
    () => getDefaultExportScale(width, height),
    [width, height]
  )

  const [stillFormat, setStillFormat] = useState<StillExportFormat>('png')
  const [animFormat, setAnimFormat] = useState<AnimationExportFormat>('gif')
  const [selectedScale, setSelectedScale] = useState<number>(defaultScale)
  const [embedMeta, setEmbedMeta] = useState<boolean>(
    settings.embedPngMetadata ?? true
  )
  const [jpegBgColor, setJpegBgColor] = useState<string>('#FFFFFF')

  // GIF / Animation options
  const [gifAlphaMode, setGifAlphaMode] = useState<GifAlphaMode>('dither')
  const [gifMatteColor, setGifMatteColor] = useState<string>('#221E2E')
  const [direction, setDirection] = useState<PlaybackDirection>(defaultDirection)
  const [loop, setLoop] = useState<boolean>(defaultLoop)
  const [selectedExportTagId, setSelectedExportTagId] = useState<string>(
    activeTagId ?? '__all__'
  )

  // Sprite sheet options (when animFormat === 'spritesheet')
  const totalFrames = Math.max(1, frames?.length ?? 1)
  const [sheetLayout, setSheetLayout] = useState<SpriteSheetLayout>('horizontal')
  const [sheetColumns, setSheetColumns] = useState<number>(
    Math.min(4, totalFrames)
  )
  const [sheetSpacing, setSheetSpacing] = useState<number>(
    settings.defaultSpriteSheetPadding ?? 0
  )

  const [encoding, setEncoding] = useState(false)
  const [shareFallbackNotice, setShareFallbackNotice] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const videoSupport = useMemo(() => getBrowserVideoExportSupport(), [open])

  useEffect(() => {
    if (open) {
      setStillFormat('png')
      setAnimFormat('gif')
      setSelectedScale(defaultScale)
      setEmbedMeta(settings.embedPngMetadata ?? true)
      setDirection(defaultDirection)
      setLoop(defaultLoop)
      setSelectedExportTagId(activeTagId ?? '__all__')
      setSheetLayout(totalFrames >= 6 ? 'grid' : 'horizontal')
      setSheetColumns(Math.max(1, Math.min(4, totalFrames)))
      setSheetSpacing(settings.defaultSpriteSheetPadding ?? 0)
      setShareFallbackNotice(false)
      setExportError(null)
    } else {
      abortRef.current?.abort()
      abortRef.current = null
      setEncoding(false)
    }
  }, [
    open,
    mode,
    defaultScale,
    defaultDirection,
    defaultLoop,
    totalFrames,
    activeTagId,
    settings.embedPngMetadata,
    settings.defaultSpriteSheetPadding,
  ])

  const selectedTag = useMemo(
    () =>
      selectedExportTagId !== '__all__'
        ? (tags ?? []).find((tg) => tg.id === selectedExportTagId) ?? null
        : null,
    [tags, selectedExportTagId]
  )

  const activeFormat = isAnimationMode ? animFormat : stillFormat

  // Effective 1x RGBA for still / current-frame modes
  const stillRgba1x = useMemo(() => {
    if (!open || isAnimationMode || layers.length === 0) return null
    return compositeLayers(layers, width, height, { palette })
  }, [open, isAnimationMode, layers, width, height, palette])

  // Sprite sheet result when animFormat === 'spritesheet'
  const spriteSheetResult = useMemo(() => {
    if (!open || !isAnimationMode || animFormat !== 'spritesheet') return null
    const safeMetas = layerMetas ?? layers
    const safeFrames: FrameMeta[] =
      frames && frames.length > 0
        ? [...frames]
        : [{ id: 'f1', durationMs: 100 }]
    const sheetScale = Math.max(1, Math.min(16, selectedScale))
    return generateSpriteSheet({
      projectName,
      canvasWidth: width,
      canvasHeight: height,
      palette,
      layerMetas: safeMetas,
      frames: safeFrames,
      cels: cels ?? {},
      celBuffers: celBuffers ?? {},
      fallbackSingleFrameLayers: layers,
      layout: sheetLayout,
      columns: sheetColumns,
      spacing: sheetSpacing,
      margin: 0,
      scale: sheetScale,
      layerFilter: 'visible',
      direction,
    })
  }, [
    open,
    isAnimationMode,
    animFormat,
    projectName,
    width,
    height,
    palette,
    layerMetas,
    layers,
    frames,
    cels,
    celBuffers,
    sheetLayout,
    sheetColumns,
    sheetSpacing,
    selectedScale,
    direction,
  ])

  // Build live preview URL
  useEffect(() => {
    if (!open) {
      setPreviewUrl(null)
      return
    }

    let revokedUrl: string | null = null
    const ctrl = new AbortController()

    if (!isAnimationMode) {
      if (!stillRgba1x || layers.length === 0) {
        setPreviewUrl(null)
        return
      }
      if (stillFormat === 'svg') {
        const svgText = encodeRgbaToCrispSvg(stillRgba1x, width, height, 8)
        const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
        revokedUrl = URL.createObjectURL(blob)
        setPreviewUrl(revokedUrl)
      } else {
        const previewScale = Math.max(
          1,
          Math.min(
            selectedScale,
            Math.max(1, Math.floor(1024 / Math.max(1, width, height)))
          )
        )
        const png = exportCompositePngBytes(layers, width, height, previewScale, {
          palette,
        }).png
        const blob = new Blob([png.slice().buffer], { type: 'image/png' })
        revokedUrl = URL.createObjectURL(blob)
        setPreviewUrl(revokedUrl)
      }
      return () => {
        if (revokedUrl) URL.revokeObjectURL(revokedUrl)
      }
    }

    // Animation mode preview
    if (animFormat === 'spritesheet') {
      if (spriteSheetResult) {
        const blob = new Blob([spriteSheetResult.pngBytes.slice().buffer], {
          type: 'image/png',
        })
        revokedUrl = URL.createObjectURL(blob)
        setPreviewUrl(revokedUrl)
      }
      return () => {
        if (revokedUrl) URL.revokeObjectURL(revokedUrl)
      }
    }

    if (animFormat === 'svg-anim') {
      const ordered = buildOrderedCompositeFrames1x({
        width,
        height,
        palette,
        layerMetas: layerMetas ?? layers,
        frames: frames ?? [],
        cels: cels ?? {},
        celBuffers: celBuffers ?? {},
        fallbackSingleFrameLayers: layers,
        direction,
        loop,
      })
      const svgText = encodeFramesToAnimatedSvg(ordered, width, height, 8, loop)
      const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })
      revokedUrl = URL.createObjectURL(blob)
      setPreviewUrl(revokedUrl)
      return () => {
        if (revokedUrl) URL.revokeObjectURL(revokedUrl)
      }
    }

    // Default animated preview via lightweight GIF
    const previewScale = Math.max(
      1,
      Math.min(
        selectedScale,
        Math.max(1, Math.floor(512 / Math.max(1, width, height)))
      )
    )
    void (async () => {
      try {
        const res = await exportTimelineAnimatedGif({
          width,
          height,
          palette,
          layerMetas: layerMetas ?? layers,
          frames: frames ?? [],
          cels: cels ?? {},
          celBuffers: celBuffers ?? {},
          fallbackSingleFrameLayers: layers,
          scale: previewScale,
          alphaMode: gifAlphaMode,
          matteColor: gifMatteColor,
          direction,
          loop,
          signal: ctrl.signal,
        })
        if (ctrl.signal.aborted) return
        const blob = new Blob([res.gif.slice().buffer], { type: 'image/gif' })
        revokedUrl = URL.createObjectURL(blob)
        setPreviewUrl(revokedUrl)
      } catch {
        // ignore aborted preview
      }
    })()

    return () => {
      ctrl.abort()
      if (revokedUrl) URL.revokeObjectURL(revokedUrl)
    }
  }, [
    open,
    isAnimationMode,
    stillFormat,
    animFormat,
    stillRgba1x,
    layers,
    layerMetas,
    frames,
    cels,
    celBuffers,
    width,
    height,
    palette,
    selectedScale,
    gifAlphaMode,
    gifMatteColor,
    direction,
    loop,
    spriteSheetResult,
  ])

  const safeBaseName = useMemo(() => {
    const base =
      projectName.trim().replace(/[\\/:*?"<>|]+/g, '_') || 'dotdot-artwork'
    if (isCurrentFrameMode) {
      const fNum = String(activeFrameIndex + 1).padStart(2, '0')
      return `${base}_frame${fNum}`
    }
    return base
  }, [projectName, isCurrentFrameMode, activeFrameIndex])

  const selectedOption =
    scaleOptions.find((o) => o.scale === selectedScale) ?? scaleOptions[0]
  const outWidth = selectedOption?.width ?? width * selectedScale
  const outHeight = selectedOption?.height ?? height * selectedScale

  const stillFormatOptions = useMemo(() => {
    const base: Array<{ value: StillExportFormat; label: string }> = [
      { value: 'png', label: t('formatPngLabel') },
      { value: 'psd', label: 'PSD (.psd / レイヤー・グループ保持)' },
    ]
    if (!isCurrentFrameMode) {
      base.push({ value: 'aseprite', label: t('formatAsepriteLabel') })
    }
    base.push(
      { value: 'svg', label: t('formatSvgLabel') },
      { value: 'webp', label: t('formatWebpLabel') },
      { value: 'bmp', label: t('formatBmpLabel') },
      { value: 'jpeg', label: t('formatJpegLabel') },
      { value: 'ico', label: t('formatIcoLabel') }
    )
    if (!isCurrentFrameMode) {
      base.push({ value: 'dotdot', label: 'dotdot (.dotdot / 独自プロジェクト形式)' })
    }
    return base
  }, [t, isCurrentFrameMode])

  const animFormatOptions = useMemo<
    Array<{ value: AnimationExportFormat; label: string }>
  >(
    () => [
      { value: 'gif', label: t('formatGifLabel') },
      { value: 'apng', label: 'APNG (.png / フルカラー透過アニメ)' },
      { value: 'webm', label: 'WebM (.webm / 動画)' },
      { value: 'mp4', label: 'MP4 (.mp4 / 動画)' },
      { value: 'svg-anim', label: t('formatSvgAnimLabel') },
      { value: 'spritesheet', label: t('formatSpriteSheetLabel') },
      { value: 'png-zip', label: t('formatPngZipLabel') },
      { value: 'aseprite', label: t('formatAsepriteLabel') },
      { value: 'dotdot', label: 'dotdot (.dotdot / 独自プロジェクト形式)' },
    ],
    [t]
  )

  const scaleSelectOpts = useMemo(
    () =>
      scaleOptions.map((opt) => ({
        value: opt.scale,
        label: opt.label,
      })),
    [scaleOptions]
  )

  const buildExportPayload = async (): Promise<{
    blob: Blob
    filename: string
    mimeType: string
  } | null> => {
    if (!isAnimationMode) {
      const rgba1x =
        stillRgba1x ?? compositeLayers(layers, width, height, { palette })

      if (stillFormat === 'png') {
        const { png, outWidth: ow, outHeight: oh } = exportCompositePngBytes(
          layers,
          width,
          height,
          selectedScale,
          { palette, embedMetadata: embedMeta }
        )
        return {
          blob: new Blob([png.slice().buffer], { type: 'image/png' }),
          filename: `${safeBaseName}_${ow}x${oh}.png`,
          mimeType: 'image/png',
        }
      }

      if (stillFormat === 'psd') {
        const psdBytes = encodeLayersToPsdBytes({
          width,
          height,
          layers,
          palette,
          scale: selectedScale,
        })
        return {
          blob: new Blob([psdBytes.slice().buffer], {
            type: 'image/vnd.adobe.photoshop',
          }),
          filename: `${safeBaseName}_${outWidth}x${outHeight}.psd`,
          mimeType: 'image/vnd.adobe.photoshop',
        }
      }

      if (stillFormat === 'svg') {
        const svgText = encodeRgbaToCrispSvg(rgba1x, width, height, selectedScale)
        return {
          blob: new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }),
          filename: `${safeBaseName}_${outWidth}x${outHeight}.svg`,
          mimeType: 'image/svg+xml',
        }
      }

      if (stillFormat === 'webp') {
        const upscaled = upscaleNearestNeighbor(rgba1x, width, height, selectedScale)
        const blob = await encodeRgbaViaCanvasMime(
          upscaled.data,
          upscaled.width,
          upscaled.height,
          'image/webp'
        )
        return {
          blob,
          filename: `${safeBaseName}_${upscaled.width}x${upscaled.height}.webp`,
          mimeType: 'image/webp',
        }
      }

      if (stillFormat === 'jpeg') {
        const upscaled = upscaleNearestNeighbor(rgba1x, width, height, selectedScale)
        const blob = await encodeRgbaViaCanvasMime(
          upscaled.data,
          upscaled.width,
          upscaled.height,
          'image/jpeg',
          { matteHex: jpegBgColor }
        )
        return {
          blob,
          filename: `${safeBaseName}_${upscaled.width}x${upscaled.height}.jpg`,
          mimeType: 'image/jpeg',
        }
      }

      if (stillFormat === 'bmp') {
        const upscaled = upscaleNearestNeighbor(rgba1x, width, height, selectedScale)
        const bmp = encodeRgbaToBmp32(
          upscaled.data,
          upscaled.width,
          upscaled.height
        )
        return {
          blob: new Blob([bmp.slice().buffer], { type: 'image/bmp' }),
          filename: `${safeBaseName}_${upscaled.width}x${upscaled.height}.bmp`,
          mimeType: 'image/bmp',
        }
      }

      if (stillFormat === 'ico') {
        const { icoBytes, icoWidth, icoHeight } = encodeRgba1xToIco(
          rgba1x,
          width,
          height,
          selectedScale
        )
        return {
          blob: new Blob([icoBytes.slice().buffer], { type: 'image/x-icon' }),
          filename: `${safeBaseName}_${icoWidth}x${icoHeight}.ico`,
          mimeType: 'image/x-icon',
        }
      }

      if (stillFormat === 'aseprite') {
        const aseRes = encodeAsepriteBytes({
          width,
          height,
          layerMetas: layerMetas ?? layers,
          frames:
            frames && frames.length > 0
              ? frames
              : [{ id: 'f1', durationMs: 100 }],
          cels: cels ?? {},
          celBuffers: celBuffers ?? {},
          fallbackSingleFrameLayers: layers,
          palette,
          paletteColors: palette.colors,
          tags,
        })
        return {
          blob: new Blob([aseRes.bytes.slice().buffer], {
            type: 'application/octet-stream',
          }),
          filename: `${safeBaseName}.aseprite`,
          mimeType: 'application/octet-stream',
        }
      }

      if (stillFormat === 'dotdot') {
        await onBeforeProjectExport?.()
        let dotBytes: Uint8Array
        if (projectId) {
          try {
            dotBytes = await exportDotdotFileFromDb(projectId)
          } catch {
            dotBytes = encodeDotdotFileFromRuntime({
              projectName,
              width,
              height,
              palette,
              layers,
              layerMetas,
              frames,
              cels,
              celBuffers,
              playbackDirection: direction,
              loopPlayback: loop,
              tags,
            })
          }
        } else {
          dotBytes = encodeDotdotFileFromRuntime({
            projectName,
            width,
            height,
            palette,
            layers,
            layerMetas,
            frames,
            cels,
            celBuffers,
            playbackDirection: direction,
            loopPlayback: loop,
            tags,
          })
        }
        return {
          blob: new Blob([dotBytes.slice().buffer], {
            type: 'application/octet-stream',
          }),
          filename: `${safeBaseName}.dotdot`,
          mimeType: 'application/octet-stream',
        }
      }
    }

    const effectiveFrames = sliceFramesForTag(frames, selectedTag)
    const effectiveDirection = selectedTag ? selectedTag.direction : direction

    // Animation export modes
    if (animFormat === 'gif') {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      setEncoding(true)
      try {
        const res = await exportTimelineAnimatedGif({
          width,
          height,
          palette,
          layerMetas: layerMetas ?? layers,
          frames: effectiveFrames,
          cels: cels ?? {},
          celBuffers: celBuffers ?? {},
          fallbackSingleFrameLayers: layers,
          scale: selectedScale,
          alphaMode: gifAlphaMode,
          matteColor: gifMatteColor,
          direction: effectiveDirection,
          loop,
          embedMetadata: embedMeta,
          signal: ctrl.signal,
        })
        const tagSuffix = selectedTag
          ? `_${selectedTag.name.replace(/[\\/:*?"<>|\s]+/g, '_')}`
          : ''
        return {
          blob: new Blob([res.gif.slice().buffer], { type: 'image/gif' }),
          filename: `${safeBaseName}${tagSuffix}_${res.outWidth}x${res.outHeight}.gif`,
          mimeType: 'image/gif',
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return null
        }
        throw err
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null
        setEncoding(false)
      }
    }

    if (animFormat === 'apng') {
      const ordered = buildOrderedCompositeFrames1x({
        width,
        height,
        palette,
        layerMetas: layerMetas ?? layers,
        frames: effectiveFrames,
        cels: cels ?? {},
        celBuffers: celBuffers ?? {},
        fallbackSingleFrameLayers: layers,
        direction: effectiveDirection,
        loop,
      })
      const apng = encodeFramesToApngBytes({
        frames1x: ordered,
        width1x: width,
        height1x: height,
        scale: selectedScale,
        loop,
      })
      const tagSuffix = selectedTag
        ? `_${selectedTag.name.replace(/[\\/:*?"<>|\s]+/g, '_')}`
        : ''
      return {
        blob: new Blob([apng.bytes.slice().buffer], { type: 'image/apng' }),
        filename: `${safeBaseName}${tagSuffix}_${apng.outWidth}x${apng.outHeight}.png`,
        mimeType: 'image/png',
      }
    }

    if (animFormat === 'webm' || animFormat === 'mp4') {
      abortRef.current?.abort()
      const ctrl = new AbortController()
      abortRef.current = ctrl
      setEncoding(true)
      try {
        const ordered = buildOrderedCompositeFrames1x({
          width,
          height,
          palette,
          layerMetas: layerMetas ?? layers,
          frames: effectiveFrames,
          cels: cels ?? {},
          celBuffers: celBuffers ?? {},
          fallbackSingleFrameLayers: layers,
          direction: effectiveDirection,
          loop,
        })
        const videoRes =
          animFormat === 'webm'
            ? await encodeFramesToWebmBlob({
                frames1x: ordered,
                width1x: width,
                height1x: height,
                scale: selectedScale,
                matteHex: gifMatteColor,
                loopCycles: loop ? 2 : 1,
                signal: ctrl.signal,
              })
            : await encodeFramesToMp4Blob({
                frames1x: ordered,
                width1x: width,
                height1x: height,
                scale: selectedScale,
                matteHex: gifMatteColor,
                loopCycles: loop ? 2 : 1,
                signal: ctrl.signal,
              })
        const ext = animFormat === 'webm' ? 'webm' : 'mp4'
        const tagSuffix = selectedTag
          ? `_${selectedTag.name.replace(/[\\/:*?"<>|\s]+/g, '_')}`
          : ''
        return {
          blob: videoRes.blob,
          filename: `${safeBaseName}${tagSuffix}_${videoRes.outWidth}x${videoRes.outHeight}.${ext}`,
          mimeType: videoRes.mimeType,
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          return null
        }
        throw err
      } finally {
        if (abortRef.current === ctrl) abortRef.current = null
        setEncoding(false)
      }
    }

    if (animFormat === 'svg-anim') {
      const ordered = buildOrderedCompositeFrames1x({
        width,
        height,
        palette,
        layerMetas: layerMetas ?? layers,
        frames: effectiveFrames,
        cels: cels ?? {},
        celBuffers: celBuffers ?? {},
        fallbackSingleFrameLayers: layers,
        direction: effectiveDirection,
        loop,
      })
      const svgText = encodeFramesToAnimatedSvg(
        ordered,
        width,
        height,
        selectedScale,
        loop
      )
      return {
        blob: new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' }),
        filename: `${safeBaseName}_${outWidth}x${outHeight}_anim.svg`,
        mimeType: 'image/svg+xml',
      }
    }

    if (animFormat === 'spritesheet') {
      if (!spriteSheetResult) return null
      return {
        blob: new Blob([spriteSheetResult.pngBytes.slice().buffer], {
          type: 'image/png',
        }),
        filename: `${safeBaseName}_sheet_${spriteSheetResult.sheetWidth}x${spriteSheetResult.sheetHeight}.png`,
        mimeType: 'image/png',
      }
    }

    if (animFormat === 'png-zip') {
      const ordered = buildOrderedCompositeFrames1x({
        width,
        height,
        palette,
        layerMetas: layerMetas ?? layers,
        frames: effectiveFrames,
        cels: cels ?? {},
        celBuffers: celBuffers ?? {},
        fallbackSingleFrameLayers: layers,
        direction: effectiveDirection,
        loop,
      })
      const zipBytes = encodeNumberedPngFramesZip(
        safeBaseName,
        ordered,
        width,
        height,
        selectedScale,
        embedMeta
      )
      return {
        blob: new Blob([zipBytes.slice().buffer], { type: 'application/zip' }),
        filename: `${safeBaseName}_${outWidth}x${outHeight}_frames.zip`,
        mimeType: 'application/zip',
      }
    }

    if (animFormat === 'aseprite') {
      const aseRes = encodeAsepriteBytes({
        width,
        height,
        layerMetas: layerMetas ?? layers,
        frames:
          frames && frames.length > 0
            ? frames
            : [{ id: 'f1', durationMs: 100 }],
        cels: cels ?? {},
        celBuffers: celBuffers ?? {},
        fallbackSingleFrameLayers: layers,
        palette,
        paletteColors: palette.colors,
        tags,
      })
      return {
        blob: new Blob([aseRes.bytes.slice().buffer], {
          type: 'application/octet-stream',
        }),
        filename: `${safeBaseName}.aseprite`,
        mimeType: 'application/octet-stream',
      }
    }

    if (animFormat === 'dotdot') {
      await onBeforeProjectExport?.()
      let dotBytes: Uint8Array
      if (projectId) {
        try {
          dotBytes = await exportDotdotFileFromDb(projectId)
        } catch {
          dotBytes = encodeDotdotFileFromRuntime({
            projectName,
            width,
            height,
            palette,
            layers,
            layerMetas,
            frames,
            cels,
            celBuffers,
            playbackDirection: direction,
            loopPlayback: loop,
            tags,
          })
        }
      } else {
        dotBytes = encodeDotdotFileFromRuntime({
          projectName,
          width,
          height,
          palette,
          layers,
          layerMetas,
          frames,
          cels,
          celBuffers,
          playbackDirection: direction,
          loopPlayback: loop,
          tags,
        })
      }
      return {
        blob: new Blob([dotBytes.slice().buffer], {
          type: 'application/octet-stream',
        }),
        filename: `${safeBaseName}.dotdot`,
        mimeType: 'application/octet-stream',
      }
    }

    return null
  }

  const handleDownload = async () => {
    if (encoding) return
    setEncoding(true)
    setExportError(null)
    try {
      await yieldForUiPaint()
      const payload = await buildExportPayload()
      if (!payload) return
      triggerBlobDownload(payload.blob, payload.filename)
      onDownloaded?.(activeFormat)
      onClose()
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'ファイルの書き出しに失敗しました'
      setExportError(msg)
      onError?.(msg)
    } finally {
      setEncoding(false)
    }
  }

  const handleDownloadSpriteJson = () => {
    if (!spriteSheetResult) return
    const blob = new Blob([spriteSheetResult.metadataJsonText], {
      type: 'application/json;charset=utf-8',
    })
    triggerBlobDownload(blob, `${safeBaseName}_sheet.json`)
    onDownloaded?.('spritesheet-json')
  }

  const handleShare = async () => {
    if (encoding) return
    setEncoding(true)
    setExportError(null)
    try {
      await yieldForUiPaint()
      const payload = await buildExportPayload()
      if (!payload) return
      const file = new File([payload.blob], payload.filename, {
        type: payload.mimeType,
      })
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean
        share?: (data?: ShareData) => Promise<void>
      }
      if (typeof nav.share === 'function') {
        const canShareFiles =
          typeof nav.canShare === 'function'
            ? nav.canShare({ files: [file] })
            : true
        if (canShareFiles) {
          try {
            await nav.share({ files: [file], title: projectName })
            onShared?.(activeFormat)
            onClose()
            return
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') {
              return
            }
          }
        }
      }
      setShareFallbackNotice(true)
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'ファイルの書き出しに失敗しました'
      setExportError(msg)
      onError?.(msg)
    } finally {
      setEncoding(false)
    }
  }

  const modalTitle = isAnimationMode
    ? t('exportAnimationModalTitle')
    : isCurrentFrameMode
      ? t('exportCurrentFrameModalTitle')
      : t('exportImageModalTitle')

  const showScaleSelector =
    activeFormat !== 'aseprite' &&
    activeFormat !== 'dotdot' &&
    activeFormat !== 'ico'

  return (
    <Modal
      open={open}
      title={modalTitle}
      onClose={() => {
        abortRef.current?.abort()
        onClose()
      }}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-3" data-testid="unified-export-modal">
        {/* Live Preview */}
        <div
          style={
            !isAnimationMode && stillFormat === 'jpeg'
              ? { backgroundColor: jpegBgColor }
              : getCheckerboardStyle(checkerDark, 10)
          }
          className="w-full h-44 border-2 border-[var(--border-pixel)] p-2.5 flex items-center justify-center overflow-hidden"
        >
          {previewUrl && (
            <img
              src={previewUrl}
              alt={safeBaseName}
              draggable={false}
              className="max-w-full max-h-full object-contain pixelated"
              data-testid="unified-export-preview-img"
            />
          )}
        </div>

        {/* Format Selector */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-[var(--text-secondary)] block">
            {t('exportFormatLabel')}
          </label>
          {isAnimationMode ? (
            <PixelSelect<AnimationExportFormat>
              value={animFormat}
              options={animFormatOptions}
              onChange={(fmt) => {
                setAnimFormat(fmt)
                setShareFallbackNotice(false)
                setExportError(null)
              }}
              ariaLabel={t('exportFormatLabel')}
              className="w-full"
              testId="export-format-select"
            />
          ) : (
            <PixelSelect<StillExportFormat>
              value={stillFormat}
              options={stillFormatOptions}
              onChange={(fmt) => {
                setStillFormat(fmt)
                setShareFallbackNotice(false)
                setExportError(null)
              }}
              ariaLabel={t('exportFormatLabel')}
              className="w-full"
              testId="export-format-select"
            />
          )}
        </div>

        {/* Size Summary */}
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
            <div className="text-[10px] text-[var(--text-secondary)]">
              {t('exportOriginalSize')}
            </div>
            <div className="font-bold mt-0.5">
              {width} × {height} px
              {isAnimationMode && frames && frames.length >= 2
                ? ` (${frames.length}F)`
                : ''}
            </div>
          </div>
          <div className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
            <div className="text-[10px] text-[var(--text-secondary)]">
              {t('exportOutputSize')}
            </div>
            <div
              className="font-bold text-[var(--accent-teal)] mt-0.5"
              data-testid="export-output-dimensions"
            >
              {activeFormat === 'aseprite'
                ? `${width} × ${height} px (.aseprite)`
                : activeFormat === 'dotdot'
                  ? `${width} × ${height} px (.dotdot)`
                  : activeFormat === 'ico'
                    ? `${Math.min(256, outWidth)} × ${Math.min(256, outHeight)} px (.ico)`
                    : activeFormat === 'spritesheet' && spriteSheetResult
                      ? `${spriteSheetResult.sheetWidth} × ${spriteSheetResult.sheetHeight} px`
                      : `${outWidth} × ${outHeight} px`}
            </div>
          </div>
        </div>

        {/* Scale Multiplier */}
        {showScaleSelector && (
          <div className="space-y-1">
            <label className="text-xs font-bold text-[var(--text-secondary)] block">
              {t('exportScaleMultiplier')}
            </label>
            <PixelSelect<number>
              value={selectedScale}
              options={scaleSelectOpts}
              onChange={setSelectedScale}
              ariaLabel={t('exportScaleMultiplier')}
              className="w-full"
              testId="export-scale-select"
            />
          </div>
        )}

        {/* Format-specific Notes & Controls */}
        {(activeFormat === 'svg' || activeFormat === 'svg-anim') && (
          <div
            className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-[11px] text-[var(--text-secondary)] leading-relaxed"
            data-testid="export-svg-note"
          >
            {t('exportSvgNote')}
          </div>
        )}

        {activeFormat === 'ico' && (
          <div
            className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-[11px] text-[var(--text-secondary)] leading-relaxed"
            data-testid="export-ico-note"
          >
            {t('exportIcoNote')}
          </div>
        )}

        {activeFormat === 'jpeg' && (
          <div className="flex items-center justify-between gap-2 p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-xs">
            <span className="font-bold text-[var(--text-secondary)]">
              {t('exportJpegBgLabel')}
            </span>
            <div className="flex items-center gap-2">
              <label className="relative w-8 h-8 border-2 border-[var(--border-pixel)] hover:border-[var(--border-strong)] cursor-pointer shrink-0 block">
                <span
                  style={{ backgroundColor: jpegBgColor }}
                  className="block w-full h-full"
                  aria-hidden="true"
                />
                <input
                  type="color"
                  value={jpegBgColor}
                  aria-label={t('exportJpegBgLabel')}
                  onChange={(e) => setJpegBgColor(e.target.value)}
                  className="sr-only"
                  data-testid="export-jpeg-bg-input"
                />
              </label>
              <span className="font-mono text-[11px] font-bold">
                {jpegBgColor.toUpperCase()}
              </span>
            </div>
          </div>
        )}

        {activeFormat === 'png-zip' && (
          <div
            className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-[11px] text-[var(--text-secondary)] leading-relaxed"
            data-testid="export-zip-note"
          >
            {t('exportZipNote')}
          </div>
        )}

        {activeFormat === 'aseprite' && (
          <div
            className="p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] space-y-1.5 text-[11px] leading-relaxed"
            data-testid="export-aseprite-note"
          >
            <p className="text-[var(--text-secondary)]">
              {t('asepriteExportNotes')}
            </p>
            {(layerMetas ?? layers).some((l) => l.clipping) && (
              <p
                className="text-[var(--accent-amber)] font-bold"
                data-testid="export-aseprite-clipping-note"
              >
                ※ Aseprite形式はクリッピングマスク属性を持たないため通常レイヤーとして保存されます（Undo履歴を含む完全保存には .dotdot をご利用ください）。
              </p>
            )}
          </div>
        )}

        {/* Metadata embedding toggle for PNG / GIF / PNG-ZIP */}
        {(activeFormat === 'png' ||
          activeFormat === 'gif' ||
          activeFormat === 'png-zip') && (
          <div className="p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] space-y-1">
            <PixelCheckbox
              checked={embedMeta}
              onChange={setEmbedMeta}
              label={t('exportEmbedMetaLabel')}
              testId="export-embed-meta-checkbox"
            />
            <p className="text-[10px] text-[var(--text-secondary)] pl-6">
              {t('exportEmbedMetaHint')}
            </p>
          </div>
        )}

        {/* GIF-specific controls */}
        {isAnimationMode && animFormat === 'gif' && (
          <div className="space-y-2 p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-xs">
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'dither', label: t('gifAlphaDither') },
                  { id: 'matte', label: t('gifAlphaMatte') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setGifAlphaMode(opt.id)}
                  className={`min-h-[34px] px-1.5 text-[11px] font-bold ${
                    gifAlphaMode === opt.id
                      ? 'pixel-btn pixel-btn-active'
                      : 'pixel-btn'
                  }`}
                  data-testid={`export-gif-alpha-${opt.id}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {gifAlphaMode === 'matte' && (
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] font-bold text-[var(--text-secondary)]">
                  {t('gifMatteColorLabel')}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[11px] font-bold">
                    {gifMatteColor.toUpperCase()}
                  </span>
                  <label className="relative w-8 h-7 border-2 border-[var(--border-pixel)] hover:border-[var(--border-strong)] cursor-pointer shrink-0 block">
                    <span
                      style={{ backgroundColor: gifMatteColor }}
                      className="block w-full h-full"
                      aria-hidden="true"
                    />
                    <input
                      type="color"
                      value={gifMatteColor}
                      aria-label={t('gifMatteColorLabel')}
                      onChange={(e) => setGifMatteColor(e.target.value)}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Animation Tag Scope Selector (when project has Animation Tags) */}
        {isAnimationMode &&
          (tags?.length ?? 0) > 0 &&
          animFormat !== 'aseprite' &&
          animFormat !== 'dotdot' &&
          animFormat !== 'spritesheet' && (
            <div className="space-y-1">
              <label className="text-xs font-bold text-[var(--text-secondary)] block">
                出力フレーム範囲（アニメーションタグ）
              </label>
              <PixelSelect<string>
                value={selectedExportTagId}
                options={[
                  {
                    value: '__all__',
                    label: `全フレーム (1〜${frames?.length ?? 1})`,
                  },
                  ...(tags ?? []).map((tg) => ({
                    value: tg.id,
                    label: `🏷 ${tg.name} (#${tg.fromFrame + 1}〜#${tg.toFrame + 1})`,
                  })),
                ]}
                onChange={setSelectedExportTagId}
                ariaLabel="出力フレーム範囲"
                className="w-full"
                testId="export-tag-scope-select"
              />
            </div>
          )}

        {/* Video Matte Background Color & Browser Codec Compatibility for WebM / MP4 */}
        {isAnimationMode && (animFormat === 'webm' || animFormat === 'mp4') && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-xs">
              <span className="font-bold text-[var(--text-secondary)]">
                動画の背景色（透過部分の塗り）
              </span>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[11px] font-bold">
                  {gifMatteColor.toUpperCase()}
                </span>
                <label className="relative w-8 h-7 border-2 border-[var(--border-pixel)] hover:border-[var(--border-strong)] cursor-pointer shrink-0 block">
                  <span
                    style={{ backgroundColor: gifMatteColor }}
                    className="block w-full h-full"
                    aria-hidden="true"
                  />
                  <input
                    type="color"
                    value={gifMatteColor}
                    aria-label="動画の背景色"
                    onChange={(e) => setGifMatteColor(e.target.value)}
                    className="sr-only"
                    data-testid="export-video-bg-input"
                  />
                </label>
              </div>
            </div>

            <div
              className={`p-2 border-2 text-[11px] leading-relaxed ${
                (animFormat === 'webm' ? videoSupport.webm : videoSupport.mp4)
                  ? 'bg-[var(--bg-elevated)] border-[var(--border-pixel)] text-[var(--text-secondary)]'
                  : 'bg-[var(--bg-elevated)] border-[var(--accent-rose)] text-[var(--text-primary)]'
              }`}
              data-testid="export-video-codec-note"
            >
              {(animFormat === 'webm' ? videoSupport.webm : videoSupport.mp4) ? (
                <span>
                  ※ 動画形式（YUV420圧縮）のため、輪郭の色にじみを抑えるには偶数倍率（2x / 4x / 8x 等）を推奨します。透過や完全無劣化が必要な場合は APNG を選択してください。
                </span>
              ) : (
                <span className="font-bold text-[var(--accent-rose)]">
                  ※ お使いのブラウザーは {animFormat.toUpperCase()} 動画エンコードに未対応です。無劣化フルカラーの APNG または GIF をご利用ください。
                </span>
              )}
            </div>
          </div>
        )}

        {/* Animation playback direction & loop (for GIF / APNG / WebM / MP4 / Animated SVG / PNG ZIP) */}
        {isAnimationMode &&
          (animFormat === 'gif' ||
            animFormat === 'apng' ||
            animFormat === 'webm' ||
            animFormat === 'mp4' ||
            animFormat === 'svg-anim' ||
            animFormat === 'png-zip') && (
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-xs">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'forward', label: t('dirForward') },
                    { id: 'reverse', label: t('dirReverse') },
                    { id: 'pingpong', label: t('dirPingpong') },
                  ] as const
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setDirection(d.id)}
                    className={`min-h-[30px] px-2 text-[11px] font-bold ${
                      direction === d.id
                        ? 'pixel-btn pixel-btn-active'
                        : 'pixel-btn'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
              {animFormat !== 'png-zip' && (
                <PixelCheckbox
                  checked={loop}
                  onChange={setLoop}
                  label={t('loopPlaybackLabel')}
                  testId="export-loop-checkbox"
                />
              )}
            </div>
          )}

        {/* Sprite Sheet controls when animFormat === 'spritesheet' */}
        {isAnimationMode && animFormat === 'spritesheet' && (
          <div className="space-y-2 p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] text-xs">
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'horizontal', label: t('spriteSheetLayoutRow') },
                  { id: 'vertical', label: t('spriteSheetLayoutCol') },
                  { id: 'grid', label: t('spriteSheetLayoutGrid') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSheetLayout(opt.id)}
                  className={`min-h-[34px] px-2 text-[11px] font-bold ${
                    sheetLayout === opt.id
                      ? 'pixel-btn pixel-btn-active'
                      : 'pixel-btn'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {sheetLayout === 'grid' && (
                <div>
                  <label className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                    {t('spriteSheetColumns')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={sheetColumns}
                    onChange={(e) =>
                      setSheetColumns(
                        Math.max(1, Math.min(64, Number(e.target.value) || 1))
                      )
                    }
                    className="w-full min-h-[32px] px-2 text-xs font-mono font-bold pixel-input"
                  />
                </div>
              )}
              <div>
                <label className="text-[10px] font-bold text-[var(--text-secondary)] block mb-1">
                  {t('spriteSheetSpacing')}
                </label>
                <input
                  type="number"
                  min={0}
                  max={64}
                  value={sheetSpacing}
                  onChange={(e) =>
                    setSheetSpacing(
                      Math.max(0, Math.min(64, Number(e.target.value) || 0))
                    )
                  }
                  className="w-full min-h-[32px] px-2 text-xs font-mono font-bold pixel-input"
                />
              </div>
            </div>
          </div>
        )}

        {exportError && (
          <div
            className="p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--accent-rose)] text-xs font-bold text-[var(--text-primary)] leading-relaxed"
            data-testid="export-error-banner"
          >
            {exportError}
          </div>
        )}

        {shareFallbackNotice && (
          <div
            className="p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--accent-amber)] text-xs text-[var(--text-primary)]"
            data-testid="export-share-fallback-notice"
          >
            {t('shareUnsupportedFallback')}
          </div>
        )}

        {encoding && (
          <div
            role="status"
            aria-live="polite"
            className="p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--accent-primary)] space-y-1.5"
            data-testid="unified-export-progress-banner"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-[var(--text-primary)]">
              <span className="flex items-center gap-1.5">
                <PixelIcon name="clock" size={14} />
                <span>{t('exportingStatusLabel')}</span>
              </span>
              {abortRef.current && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="pixel-btn pixel-btn-danger min-h-[28px] px-2.5 text-[11px] font-bold"
                  data-testid="unified-export-cancel-btn"
                >
                  {t('cancel')}
                </button>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
              {t('exportingStatusHint')}
            </p>
          </div>
        )}

        {/* Primary Download + Share Actions */}
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            disabled={encoding}
            onClick={() => void handleDownload()}
            className="min-h-[46px] min-w-0 px-3 pixel-btn pixel-btn-active text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5"
            data-testid="unified-export-download-btn"
          >
            <PixelIcon name={encoding ? 'clock' : 'download'} size={16} />
            <span className="truncate">
              {encoding ? t('exportingStatusLabel') : t('exportSaveFileBtn')}
            </span>
          </button>

          <button
            type="button"
            disabled={encoding}
            onClick={() => void handleShare()}
            className="min-h-[46px] min-w-0 px-3 pixel-btn pixel-btn-teal text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5"
            data-testid="unified-export-share-btn"
          >
            <PixelIcon name={encoding ? 'clock' : 'share'} size={16} />
            <span className="truncate">
              {encoding ? t('exportingStatusLabel') : t('exportShareFileBtn')}
            </span>
          </button>
        </div>

        {/* Extra JSON metadata button when Sprite Sheet format is selected */}
        {isAnimationMode && animFormat === 'spritesheet' && (
          <button
            type="button"
            onClick={handleDownloadSpriteJson}
            className="w-full min-h-[38px] px-3 pixel-btn text-xs font-bold flex items-center justify-center gap-1.5"
            data-testid="unified-export-sprite-json-btn"
          >
            <PixelIcon name="sheet" size={14} />
            <span>{t('spriteSheetDownloadJson')}</span>
          </button>
        )}
      </div>
    </Modal>
  )
}

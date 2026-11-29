import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { PixelIcon } from '../components/common/PixelIcon'
import { useI18n } from '../i18n/I18nContext'

/**
 * Pure client-side crisp Pixel QR Code SVG (`shape-rendering="crispEdges"`, zero external network calls!).
 */
export function PixelQrCode({
  value,
  size = 200,
  testId = 'rtc-qr-code',
}: {
  value: string
  size?: number
  testId?: string
}) {
  const [svgMarkup, setSvgMarkup] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    if (!value) {
      setSvgMarkup('')
      return
    }
    void QRCode.toString(value, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      color: {
        dark: '#181422',
        light: '#ffffff',
      },
    })
      .then((svg) => {
        if (!cancelled) {
          setSvgMarkup(
            svg.replace(
              '<svg ',
              '<svg shape-rendering="crispEdges" style="width:100%;height:100%;display:block;" '
            )
          )
        }
      })
      .catch(() => {
        if (!cancelled) setSvgMarkup('')
      })

    return () => {
      cancelled = true
    }
  }, [value])

  return (
    <div
      style={{ width: `${size}px`, height: `${size}px` }}
      className="mx-auto p-2 bg-white border-2 border-[var(--border-strong)] flex items-center justify-center select-none shrink-0"
      data-testid={testId}
      data-qr-value={value}
    >
      {svgMarkup ? (
        <div
          className="w-full h-full"
          dangerouslySetInnerHTML={{ __html: svgMarkup }}
        />
      ) : (
        <div className="w-full h-full bg-white" />
      )}
    </div>
  )
}

/**
 * In-app Camera QR Scanner (`jsQR` 100% local decoding, camera stream stopped immediately on scan or unmount).
 */
export function QrCameraScanner({
  onDetected,
  onCancel,
}: {
  onDetected: (decodedText: string) => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [cameraError, setCameraError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    let stream: MediaStream | null = null
    let timerId: number | null = null

    const stopStream = () => {
      if (timerId !== null) {
        window.clearInterval(timerId)
        timerId = null
      }
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.stop()
          } catch {
            // ignore
          }
        }
        stream = null
      }
      if (videoRef.current) {
        try {
          videoRef.current.pause()
        } catch {
          // ignore in jsdom
        }
        videoRef.current.srcObject = null
      }
    }

    void (async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(t('rtcCameraUnavailable'))
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        if (cancelled) {
          stopStream()
          return
        }
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        try {
          await video.play()
        } catch {
          // ignore autoplay promise warning
        }

        timerId = window.setInterval(() => {
          if (cancelled || !videoRef.current) return
          const v = videoRef.current
          if (v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
            return
          }
          if (!canvasRef.current) {
            canvasRef.current = document.createElement('canvas')
          }
          const c = canvasRef.current
          const targetW = Math.min(480, v.videoWidth)
          const targetH = Math.max(
            1,
            Math.round((v.videoHeight * targetW) / v.videoWidth)
          )
          if (c.width !== targetW || c.height !== targetH) {
            c.width = targetW
            c.height = targetH
          }
          const ctx = c.getContext('2d', { willReadFrequently: true })
          if (!ctx) return
          ctx.drawImage(v, 0, 0, targetW, targetH)
          const imageData = ctx.getImageData(0, 0, targetW, targetH)
          const code = jsQR(imageData.data, targetW, targetH)
          if (code && code.data) {
            cancelled = true
            stopStream()
            onDetected(code.data)
          }
        }, 220)
      } catch {
        if (!cancelled) {
          setCameraError(t('rtcCameraUnavailable'))
        }
      }
    })()

    return () => {
      cancelled = true
      stopStream()
    }
  }, [onDetected, t])

  return (
    <div
      className="pixel-card p-3 space-y-2.5"
      data-testid="rtc-qr-camera-scanner"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold flex items-center gap-1.5">
          <PixelIcon name="camera" size={14} />
          <span>{t('rtcScanQrBtn')}</span>
        </span>
        <button
          type="button"
          onClick={onCancel}
          className="pixel-btn min-h-[30px] px-2.5 text-xs font-bold"
          data-testid="rtc-cancel-scan-btn"
        >
          {t('cancel')}
        </button>
      </div>

      {cameraError ? (
        <p
          className="text-xs font-bold text-[var(--accent-rose)] py-3 text-center"
          data-testid="rtc-camera-error"
        >
          {cameraError}
        </p>
      ) : (
        <div className="relative aspect-square max-w-[240px] mx-auto border-2 border-[var(--border-strong)] bg-black overflow-hidden">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <div className="pointer-events-none absolute inset-5 border-2 border-dashed border-[var(--accent-teal)]" />
        </div>
      )}
    </div>
  )
}

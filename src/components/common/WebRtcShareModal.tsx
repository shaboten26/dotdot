import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectRecord } from '../../types'
import { Modal } from './Modal'
import { PixelIcon } from './PixelIcon'
import { PixelThumbnail } from './PixelThumbnail'
import { formatByteSize } from '../../db/database'
import {
  exportSingleProjectBundleBytes,
  importSingleProjectBundleBytes,
} from '../../webrtc/projectBundle'
import {
  buildRtcInviteUrl,
  generateSecureRoomId,
  RtcPeerSession,
  type RtcConnectionPhase,
  type TransferProgressInfo,
} from '../../webrtc/peerSession'
import { PixelQrCode } from '../../webrtc/QrCodeTools'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'

interface WebRtcShareModalProps {
  open: boolean
  onClose: () => void
  /**
   * When `role === 'sender'`, generates a fresh room, shows QR + link,
   * and automatically streams `projectId` over WebRTC DataChannel once the recipient connects.
   * When `role === 'receiver'`, joins `initialRoomId` scanned from QR and imports the received artwork!
   */
  role: 'sender' | 'receiver'
  projectId?: string
  projectName?: string
  thumbnailPng?: Uint8Array
  /** Optional async flush called before serializing (e.g. flushing Editor's debounced IndexedDB save) */
  onBeforeExport?: () => Promise<void>
  initialRoomId?: string
  onOpenReceivedProject?: (project: ProjectRecord) => void
}

export function WebRtcShareModal({
  open,
  onClose,
  role,
  projectId,
  projectName,
  thumbnailPng,
  onBeforeExport,
  initialRoomId,
  onOpenReceivedProject,
}: WebRtcShareModalProps) {
  const { settings, refreshProjects, showToast } = useApp()
  const { t } = useI18n()

  const [roomId, setRoomId] = useState<string>('')
  const [phase, setPhase] = useState<RtcConnectionPhase>('idle')
  const [wsClosedAfterConnect, setWsClosedAfterConnect] = useState(false)
  const [progress, setProgress] = useState<TransferProgressInfo | null>(null)
  const [transferComplete, setTransferComplete] = useState(false)
  const [receivedProject, setReceivedProject] = useState<ProjectRecord | null>(
    null
  )
  const [retryNonce, setRetryNonce] = useState(0)

  const sessionRef = useRef<RtcPeerSession | null>(null)
  const sentForSessionRef = useRef(false)

  const cleanupSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close()
      sessionRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!open) {
      cleanupSession()
      setPhase('idle')
      setProgress(null)
      setTransferComplete(false)
      setReceivedProject(null)
      setWsClosedAfterConnect(false)
      sentForSessionRef.current = false
      return
    }

    const activeRoomId =
      role === 'receiver' && initialRoomId
        ? initialRoomId
        : generateSecureRoomId(20)

    setRoomId(activeRoomId)
    setPhase('waiting-peer')
    setProgress(null)
    setTransferComplete(false)
    setReceivedProject(null)
    setWsClosedAfterConnect(false)
    sentForSessionRef.current = false

    const session = new RtcPeerSession({
      roomId: activeRoomId,
      onPhaseChange: (nextPhase) => {
        setPhase(nextPhase)
        if (
          nextPhase === 'connected' &&
          role === 'sender' &&
          projectId &&
          !sentForSessionRef.current
        ) {
          sentForSessionRef.current = true
          void (async () => {
            try {
              if (onBeforeExport) {
                await onBeforeExport()
              }
              const exported = await exportSingleProjectBundleBytes(projectId)
              await session.sendArtworkBundle(exported)
              setTransferComplete(true)
              showToast(t('rtcSentComplete'), 'success')
            } catch {
              setPhase('failed')
            }
          })()
        }
      },
      onSignalingSocketClosed: () => {
        setWsClosedAfterConnect(true)
      },
      onTransferProgress: (info) => {
        setProgress(info)
      },
      onArtworkReceived: (payload) => {
        void (async () => {
          try {
            const imported = await importSingleProjectBundleBytes(
              payload.bundleBytes
            )
            await refreshProjects()
            setReceivedProject(imported)
            setTransferComplete(true)
            showToast(t('rtcReceivedComplete'), 'success')
          } catch {
            setPhase('failed')
          }
        })()
      },
    })

    sessionRef.current = session
    session.start()

    return () => {
      session.close()
      if (sessionRef.current === session) {
        sessionRef.current = null
      }
    }
  }, [
    open,
    role,
    projectId,
    initialRoomId,
    retryNonce,
    cleanupSession,
    onBeforeExport,
    refreshProjects,
    showToast,
    t,
  ])

  const inviteUrl = roomId ? buildRtcInviteUrl(roomId, 'share') : ''

  const handleCopyLink = async () => {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      showToast(t('rtcLinkCopiedToast'), 'info')
    } catch {
      // Fallback selection
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('rtcShareModalTitle')}>
      <div className="space-y-3" data-testid="webrtc-share-modal">
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          {t('rtcShareModalDesc')}
        </p>

        {/* Sender Artwork Summary */}
        {role === 'sender' && projectName && (
          <div className="pixel-card p-2.5 flex items-center gap-2.5">
            {thumbnailPng && (
              <div className="w-11 h-11 border-2 border-[var(--border-pixel)] shrink-0 overflow-hidden">
                <PixelThumbnail
                  pngBytes={thumbnailPng}
                  alt={projectName}
                  checkerDark={settings.checkerboardDark}
                  className="w-full h-full"
                />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold truncate">{projectName}</div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                WebRTC DataChannel (1:1 P2P)
              </div>
            </div>
          </div>
        )}

        {/* QR Code & Link (shown while waiting for peer on sender) */}
        {role === 'sender' &&
          (phase === 'waiting-peer' || phase === 'idle') &&
          inviteUrl && (
            <div className="pixel-card p-3 space-y-2.5 text-center">
              <PixelQrCode
                value={inviteUrl}
                size={196}
                testId="webrtc-share-qr"
              />
              <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                <span>Code:</span>
                <code
                  className="px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-pixel)] text-[var(--text-primary)] select-all"
                  data-testid="webrtc-share-room-code"
                >
                  {roomId}
                </code>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyLink()}
                className="w-full min-h-[38px] px-3 pixel-btn text-xs font-bold flex items-center justify-center gap-1.5"
                data-testid="webrtc-share-copy-link-btn"
              >
                <PixelIcon name="link" size={14} />
                <span>{t('rtcCopyLinkBtn')}</span>
              </button>
            </div>
          )}

        {/* Status Banner */}
        <div
          className={`pixel-card p-3 space-y-2 ${
            phase === 'failed'
              ? 'border-[var(--accent-rose)]'
              : phase === 'connected' || transferComplete
                ? 'border-[var(--accent-teal)]'
                : ''
          }`}
          data-testid="webrtc-share-status-box"
          data-phase={phase}
          data-ws-closed={wsClosedAfterConnect ? 'true' : 'false'}
        >
          <div className="flex items-center gap-2 text-xs font-bold">
            <PixelIcon
              name={
                phase === 'failed'
                  ? 'close'
                  : transferComplete
                    ? 'check'
                    : 'devices'
              }
              size={15}
              className={
                phase === 'failed'
                  ? 'text-[var(--accent-rose)]'
                  : 'text-[var(--accent-teal)]'
              }
            />
            <span data-testid="webrtc-share-status-text">
              {phase === 'failed'
                ? t('rtcStatusFailed')
                : transferComplete
                  ? role === 'sender'
                    ? t('rtcSentComplete')
                    : t('rtcReceivedComplete')
                  : phase === 'connected'
                    ? role === 'sender'
                      ? t('rtcSendingArtwork')
                      : t('rtcReceivingArtwork')
                    : phase === 'connecting'
                      ? t('rtcStatusConnecting')
                      : t('rtcStatusWaitingPeer')}
            </span>
          </div>

          {progress && !transferComplete && phase !== 'failed' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                <span className="truncate">{progress.projectName}</span>
                <span>
                  {formatByteSize(progress.transferredBytes)} /{' '}
                  {formatByteSize(progress.totalBytes)}
                </span>
              </div>
              <div className="w-full h-2.5 bg-[var(--bg-app)] border border-[var(--border-pixel)] overflow-hidden">
                <div
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (progress.transferredBytes /
                          Math.max(1, progress.totalBytes)) *
                          100
                      )
                    )}%`,
                  }}
                  className="h-full bg-[var(--accent-teal)]"
                />
              </div>
            </div>
          )}

          {phase === 'failed' && role === 'sender' && (
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="w-full min-h-[38px] px-3 pixel-btn pixel-btn-active text-xs font-bold flex items-center justify-center gap-1.5"
              data-testid="webrtc-share-retry-btn"
            >
              <PixelIcon name="rotRight" size={14} />
              <span>{t('rtcRetryBtn')}</span>
            </button>
          )}

          {receivedProject && onOpenReceivedProject && (
            <button
              type="button"
              onClick={() => {
                onOpenReceivedProject(receivedProject)
                onClose()
              }}
              className="w-full min-h-[42px] px-3 pixel-btn pixel-btn-teal text-xs font-bold flex items-center justify-center gap-1.5"
              data-testid="webrtc-open-received-btn"
            >
              <PixelIcon name="eye" size={15} />
              <span>
                {t('rtcOpenReceivedArtworkBtn')} ({receivedProject.name})
              </span>
            </button>
          )}
        </div>

        <p className="text-[10px] leading-relaxed text-[var(--text-secondary)]">
          {t('rtcPrivacyNote')}
        </p>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn min-h-[40px] px-4 text-xs font-bold"
            data-testid="webrtc-share-close-btn"
          >
            {t('close')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

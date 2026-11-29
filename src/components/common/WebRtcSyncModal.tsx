import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  parseRtcInviteInput,
  RtcPeerSession,
  type RtcConnectionPhase,
  type TransferProgressInfo,
} from '../../webrtc/peerSession'
import { PixelQrCode, QrCameraScanner } from '../../webrtc/QrCodeTools'
import { sortProjectsByGalleryMode } from '../../utils/gallerySort'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'

interface SessionTransferLogItem {
  id: string
  direction: 'sent' | 'received'
  projectName: string
  projectId?: string
  timestamp: number
}

interface WebRtcSyncModalProps {
  open: boolean
  onClose: () => void
  /** When opened via `?rtc=<roomId>&mode=sync`, joins that room immediately */
  initialJoinRoomId?: string | null
  onOpenProject?: (projectId: string) => void
}

/**
 * Bidirectional 1-to-1 Device Sync Modal (`他のデバイスと通信`) for GalleryPage (`/`):
 * - Host tab: displays a crisp client-side QR code (`?rtc=<roomId>&mode=sync`) + room code & copyable link.
 * - Join tab: lets the user scan the other device's QR code via camera OR paste a room code / invite URL.
 * - Once WebRTC `RTCDataChannel` opens, the Durable Object WebSocket is closed immediately,
 *   and BOTH devices can tap any artwork in their Gallery list to send it back and forth in real time!
 * - Incoming artworks are imported into IndexedDB as brand-new projects (with full layers, cels, palette, and Undo/Redo history)
 *   and immediately appear in the Gallery!
 */
export function WebRtcSyncModal({
  open,
  onClose,
  initialJoinRoomId,
  onOpenProject,
}: WebRtcSyncModalProps) {
  const { projects, settings, refreshProjects, showToast } = useApp()
  const { t } = useI18n()

  const [entryTab, setEntryTab] = useState<'host' | 'join'>('host')
  const [activeRoomId, setActiveRoomId] = useState<string>('')
  const [joinInput, setJoinInput] = useState<string>('')
  const [cameraScanOpen, setCameraScanOpen] = useState(false)
  const [phase, setPhase] = useState<RtcConnectionPhase>('idle')
  const [wsClosedAfterConnect, setWsClosedAfterConnect] = useState(false)
  const [progress, setProgress] = useState<TransferProgressInfo | null>(null)
  const [sendingProjectId, setSendingProjectId] = useState<string | null>(null)
  const [transferLogs, setTransferLogs] = useState<SessionTransferLogItem[]>([])

  const sessionRef = useRef<RtcPeerSession | null>(null)

  const sortedProjects = useMemo(
    (): ProjectRecord[] =>
      sortProjectsByGalleryMode(projects, settings.gallerySortMode),
    [projects, settings.gallerySortMode]
  )

  const cleanupSession = useCallback(() => {
    if (sessionRef.current) {
      sessionRef.current.close()
      sessionRef.current = null
    }
  }, [])

  const startRoomSession = useCallback(
    (roomToConnect: string) => {
      cleanupSession()
      setActiveRoomId(roomToConnect)
      setPhase('waiting-peer')
      setWsClosedAfterConnect(false)
      setProgress(null)
      setSendingProjectId(null)

      const session = new RtcPeerSession({
        roomId: roomToConnect,
        onPhaseChange: (nextPhase) => {
          setPhase(nextPhase)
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
              setProgress(null)
              setTransferLogs((prev) => [
                {
                  id: `${payload.transferId}-recv`,
                  direction: 'received',
                  projectName: imported.name,
                  projectId: imported.id,
                  timestamp: Date.now(),
                },
                ...prev,
              ])
              showToast(
                `${t('rtcReceivedComplete')} (${imported.name})`,
                'success'
              )
            } catch {
              showToast(t('rtcStatusFailed'), 'error')
            }
          })()
        },
      })

      sessionRef.current = session
      session.start()
    },
    [cleanupSession, refreshProjects, showToast, t]
  )

  useEffect(() => {
    if (!open) {
      cleanupSession()
      setCameraScanOpen(false)
      setPhase('idle')
      setProgress(null)
      setSendingProjectId(null)
      setTransferLogs([])
      setWsClosedAfterConnect(false)
      return
    }

    if (initialJoinRoomId) {
      setEntryTab('join')
      setJoinInput(initialJoinRoomId)
      startRoomSession(initialJoinRoomId)
    } else {
      setEntryTab('host')
      const freshRoom = generateSecureRoomId(20)
      startRoomSession(freshRoom)
    }

    return () => {
      cleanupSession()
    }
  }, [open, initialJoinRoomId, cleanupSession, startRoomSession])

  const handleSwitchTab = (tab: 'host' | 'join') => {
    if (tab === entryTab) return
    setEntryTab(tab)
    setCameraScanOpen(false)
    if (tab === 'host') {
      startRoomSession(generateSecureRoomId(20))
    } else {
      cleanupSession()
      setPhase('idle')
      setActiveRoomId('')
    }
  }

  const handleJoinByInput = (raw: string) => {
    const parsed = parseRtcInviteInput(raw)
    if (!parsed) {
      setPhase('failed')
      return
    }
    setCameraScanOpen(false)
    startRoomSession(parsed.roomId)
  }

  const handleSendArtwork = async (proj: ProjectRecord) => {
    const session = sessionRef.current
    if (!session || phase !== 'connected' || sendingProjectId) return

    setSendingProjectId(proj.id)
    try {
      const exported = await exportSingleProjectBundleBytes(proj.id)
      const transferId = await session.sendArtworkBundle(exported)
      setProgress(null)
      setTransferLogs((prev) => [
        {
          id: `${transferId}-sent`,
          direction: 'sent',
          projectName: proj.name,
          projectId: proj.id,
          timestamp: Date.now(),
        },
        ...prev,
      ])
      showToast(`${t('rtcSentComplete')} (${proj.name})`, 'success')
    } catch {
      showToast(t('rtcStatusFailed'), 'error')
    } finally {
      setSendingProjectId(null)
    }
  }

  const inviteUrl = activeRoomId
    ? buildRtcInviteUrl(activeRoomId, 'sync')
    : ''

  const handleCopyInvite = async () => {
    if (!inviteUrl) return
    try {
      await navigator.clipboard.writeText(inviteUrl)
      showToast(t('rtcLinkCopiedToast'), 'info')
    } catch {
      // ignore
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('rtcSyncModalTitle')}>
      <div className="space-y-3" data-testid="webrtc-sync-modal">
        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
          {t('rtcSyncModalDesc')}
        </p>

        {/* Connection Setup (shown while not yet P2P connected) */}
        {phase !== 'connected' && (
          <div className="space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleSwitchTab('host')}
                aria-pressed={entryTab === 'host'}
                className={`min-h-[38px] px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 ${
                  entryTab === 'host'
                    ? 'pixel-btn pixel-btn-active'
                    : 'pixel-btn'
                }`}
                data-testid="webrtc-sync-tab-host"
              >
                <PixelIcon name="qr" size={14} />
                <span>{t('rtcTabShowQr')}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSwitchTab('join')}
                aria-pressed={entryTab === 'join'}
                className={`min-h-[38px] px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 ${
                  entryTab === 'join'
                    ? 'pixel-btn pixel-btn-active'
                    : 'pixel-btn'
                }`}
                data-testid="webrtc-sync-tab-join"
              >
                <PixelIcon name="camera" size={14} />
                <span>{t('rtcTabJoinPeer')}</span>
              </button>
            </div>

            {entryTab === 'host' && inviteUrl && phase !== 'failed' && (
              <div className="pixel-card p-3 space-y-2.5 text-center">
                <PixelQrCode
                  value={inviteUrl}
                  size={192}
                  testId="webrtc-sync-qr"
                />
                <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-[var(--text-secondary)]">
                  <span>Code:</span>
                  <code
                    className="px-2 py-0.5 bg-[var(--bg-elevated)] border border-[var(--border-pixel)] text-[var(--text-primary)] select-all"
                    data-testid="webrtc-sync-room-code"
                  >
                    {activeRoomId}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="w-full min-h-[36px] px-3 pixel-btn text-xs font-bold flex items-center justify-center gap-1.5"
                  data-testid="webrtc-sync-copy-link-btn"
                >
                  <PixelIcon name="link" size={14} />
                  <span>{t('rtcCopyLinkBtn')}</span>
                </button>
              </div>
            )}

            {entryTab === 'join' && (
              <div className="pixel-card p-3 space-y-2.5">
                {cameraScanOpen ? (
                  <QrCameraScanner
                    onDetected={(decoded) => {
                      setJoinInput(decoded)
                      handleJoinByInput(decoded)
                    }}
                    onCancel={() => setCameraScanOpen(false)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setCameraScanOpen(true)}
                    className="w-full min-h-[40px] px-3 pixel-btn pixel-btn-teal text-xs font-bold flex items-center justify-center gap-1.5"
                    data-testid="webrtc-sync-open-scanner-btn"
                  >
                    <PixelIcon name="camera" size={15} />
                    <span>{t('rtcScanQrBtn')}</span>
                  </button>
                )}

                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-[var(--text-secondary)]">
                    {t('rtcRoomCodeLabel')}
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleJoinByInput(joinInput)
                        }
                      }}
                      placeholder={t('rtcRoomCodePlaceholder')}
                      className="pixel-input flex-1 min-w-0 px-2.5 py-2 text-xs font-bold"
                      data-testid="webrtc-sync-room-input"
                    />
                    <button
                      type="button"
                      disabled={!joinInput.trim()}
                      onClick={() => handleJoinByInput(joinInput)}
                      className="pixel-btn pixel-btn-active min-h-[38px] px-3 text-xs font-bold shrink-0"
                      data-testid="webrtc-sync-connect-btn"
                    >
                      {t('rtcConnectBtn')}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Connection Status Banner */}
        <div
          className={`pixel-card p-3 space-y-2 ${
            phase === 'failed'
              ? 'border-[var(--accent-rose)]'
              : phase === 'connected'
                ? 'border-[var(--accent-teal)]'
                : ''
          }`}
          data-testid="webrtc-sync-status-box"
          data-phase={phase}
          data-ws-closed={wsClosedAfterConnect ? 'true' : 'false'}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold min-w-0">
              <PixelIcon
                name={
                  phase === 'failed'
                    ? 'close'
                    : phase === 'connected'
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
              <span data-testid="webrtc-sync-status-text">
                {phase === 'failed'
                  ? t('rtcStatusFailed')
                  : phase === 'connected'
                    ? t('rtcStatusConnected')
                    : phase === 'connecting'
                      ? t('rtcStatusConnecting')
                      : phase === 'closed'
                        ? t('rtcStatusClosed')
                        : entryTab === 'join' && !activeRoomId
                          ? t('rtcRoomCodeLabel')
                          : t('rtcStatusWaitingPeer')}
              </span>
            </div>

            {(phase === 'failed' || phase === 'closed') && (
              <button
                type="button"
                onClick={() => {
                  setEntryTab('host')
                  startRoomSession(generateSecureRoomId(20))
                }}
                className="pixel-btn min-h-[30px] px-2.5 text-[11px] font-bold shrink-0"
                data-testid="webrtc-sync-retry-btn"
              >
                {t('rtcRetryBtn')}
              </button>
            )}
          </div>

          {progress && phase === 'connected' && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                <span className="truncate">
                  {progress.direction === 'send'
                    ? t('rtcSendingArtwork')
                    : t('rtcReceivingArtwork')}{' '}
                  ({progress.projectName})
                </span>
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
        </div>

        {/* Connected Bidirectional Artwork Exchange Panel */}
        {phase === 'connected' && (
          <div
            className="space-y-3"
            data-testid="webrtc-sync-connected-workspace"
          >
            <div className="pixel-card p-3 space-y-2">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <PixelIcon name="share" size={14} />
                <span>{t('rtcSelectArtworkToSend')}</span>
              </div>

              {sortedProjects.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)] py-2">
                  {t('rtcNoArtworksToSend')}
                </p>
              ) : (
                <div
                  className="max-h-[34dvh] overflow-y-auto space-y-1.5 pr-0.5"
                  data-testid="webrtc-sync-project-list"
                >
                  {sortedProjects.map((proj) => {
                    const isSendingThis = sendingProjectId === proj.id
                    return (
                      <div
                        key={proj.id}
                        className="flex items-center justify-between gap-2 p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]"
                        data-testid={`webrtc-sync-project-row-${proj.id}`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-9 h-9 border border-[var(--border-pixel)] shrink-0 overflow-hidden">
                            <PixelThumbnail
                              pngBytes={proj.thumbnailPng}
                              alt={proj.name}
                              checkerDark={settings.checkerboardDark}
                              className="w-full h-full"
                            />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate">
                              {proj.name}
                            </div>
                            <div className="text-[10px] text-[var(--text-secondary)]">
                              {proj.width}×{proj.height}px
                            </div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={Boolean(sendingProjectId)}
                          onClick={() => void handleSendArtwork(proj)}
                          className="pixel-btn pixel-btn-teal min-h-[34px] px-3 text-xs font-bold flex items-center gap-1 shrink-0"
                          data-testid={`webrtc-sync-send-btn-${proj.id}`}
                        >
                          <PixelIcon name="share" size={13} />
                          <span>
                            {isSendingThis ? '...' : t('rtcSendBtn')}
                          </span>
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            {transferLogs.length > 0 && (
              <div
                className="pixel-card p-3 space-y-1.5"
                data-testid="webrtc-sync-transfer-log"
              >
                <div className="text-[11px] font-bold text-[var(--text-secondary)]">
                  {t('rtcTransferLogTitle')} ({transferLogs.length})
                </div>
                <div className="max-h-[20dvh] overflow-y-auto space-y-1">
                  {transferLogs.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-2 py-1.5 bg-[var(--bg-elevated)] border border-[var(--border-pixel)] text-xs"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-bold border border-[var(--border-strong)] shrink-0 ${
                            item.direction === 'received'
                              ? 'bg-[var(--accent-teal)] text-[var(--accent-teal-fg)]'
                              : 'bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]'
                          }`}
                        >
                          {item.direction === 'received'
                            ? t('rtcTransferReceivedBadge')
                            : t('rtcTransferSentBadge')}
                        </span>
                        <span className="font-bold truncate">
                          {item.projectName}
                        </span>
                      </div>

                      {item.direction === 'received' &&
                        item.projectId &&
                        onOpenProject && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenProject(item.projectId!)
                              onClose()
                            }}
                            className="pixel-btn min-h-[26px] px-2 text-[11px] font-bold shrink-0"
                            data-testid={`webrtc-sync-open-received-${item.projectId}`}
                          >
                            {t('detail')}
                          </button>
                        )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <p className="text-[10px] leading-relaxed text-[var(--text-secondary)]">
          {t('rtcPrivacyNote')}
        </p>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn min-h-[40px] px-4 text-xs font-bold"
            data-testid="webrtc-sync-close-btn"
          >
            {phase === 'connected' ? t('rtcDisconnectBtn') : t('close')}
          </button>
        </div>
      </div>
    </Modal>
  )
}

import { Suspense, ViewTransition, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { motion } from 'motion/react'
import type { AppSettings, GalleryTileSize, ProjectRecord } from '../types'
import { createNewProject, db } from '../db/database'
import { exportEnvironmentPackZip } from '../db/envPack'
import { MAX_CANVAS_SIZE, MIN_CANVAS_SIZE } from '../engine/pixelBuffer'
import { useApp } from '../state/AppContext'
import { useI18n } from '../i18n/I18nContext'
import { Modal } from '../components/common/Modal'
import {
  TutorialGuideCard,
} from '../components/common/TutorialGuideCard'
import { parseRtcInviteInput } from '../webrtc/peerSession'

const UnifiedImportModal = lazy(() =>
  import('../components/common/UnifiedImportModal').then((m) => ({
    default: m.UnifiedImportModal,
  }))
)
const CameraCaptureModal = lazy(() =>
  import('../components/common/CameraCaptureModal').then((m) => ({
    default: m.CameraCaptureModal,
  }))
)
const WebRtcShareModal = lazy(() =>
  import('../components/common/WebRtcShareModal').then((m) => ({
    default: m.WebRtcShareModal,
  }))
)
const WebRtcSyncModal = lazy(() =>
  import('../components/common/WebRtcSyncModal').then((m) => ({
    default: m.WebRtcSyncModal,
  }))
)
import {
  PixelEmptyCanvasArt,
  PixelIcon,
  PixelLoadingIndicator,
} from '../components/common/PixelIcon'
import {
  DotDotAppIcon,
  DotDotWordmark,
} from '../components/common/DotDotBrand'
import { PixelSelect } from '../components/common/PixelSelect'
import { PixelSlider } from '../components/common/PixelSlider'
import { PixelThumbnail } from '../components/common/PixelThumbnail'
import { CanvasSizePresetsPicker } from '../components/common/CanvasSizePresetsPicker'
import { useLongPressReorder } from '../utils/useLongPressReorder'
import { sortProjectsByGalleryMode } from '../utils/gallerySort'
import {
  useViewTransitionNavigate,
  VTButtonLink,
} from '../components/common/ViewTransitionNav'

/**
 * GalleryPage (`/`):
 * - Standard home screen on app startup (never auto-opens an empty canvas).
 * - Section 10: Tapping an artwork tile MUST open the Project Viewing Screen (`/project/:id`), NEVER directly `/editor/:id`!
 * - Uses shared 5 standard + custom `CanvasSizePresetsPicker` in New Artwork modal.
 * - Uses `PixelSelect` for sort order & `useLongPressReorder` for manual reordering.
 * - Section 11: Non-intrusive 30-day / 7-day Environment Pack Backup Reminder banner.
 */
export function GalleryPage() {
  const {
    ready,
    projects,
    palettes,
    settings,
    reducedMotion,
    backupReminderDue,
    originStorageStatus,
    lowStorageWarningDue,
    migrationProgress,
    tutorialStep,
    setTutorialStep,
    skipTutorial,
    updateSettings,
    refreshProjects,
    reorderProjectsManual,
    markEnvPackExported,
    snoozeBackupReminder,
    snoozeLowStorageWarning,
    showToast,
  } = useApp()
  const { t } = useI18n()
  const vtNavigate = useViewTransitionNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const [newModalOpen, setNewModalOpen] = useState(false)
  const [importModalOpen, setImportModalOpen] = useState(false)
  const [cameraCaptureOpen, setCameraCaptureOpen] = useState(false)
  const [webrtcSyncOpen, setWebrtcSyncOpen] = useState(false)
  const [webrtcSyncJoinRoomId, setWebrtcSyncJoinRoomId] = useState<string | null>(
    null
  )
  const [webrtcReceiveRoomId, setWebrtcReceiveRoomId] = useState<string | null>(
    null
  )
  const [newName, setNewName] = useState('')
  const [newW, setNewW] = useState(32)
  const [newH, setNewH] = useState(32)
  const [selectedPaletteId, setSelectedPaletteId] = useState<string>(
    () => palettes[0]?.id ?? ''
  )
  const [reorderMode, setReorderMode] = useState(false)
  const gridContainerRef = useRef<HTMLDivElement | null>(null)

  // Auto-open WebRTC Receiver or Sync Session when visiting an invite URL (`/?rtc=<roomId>&mode=share|sync`)
  useEffect(() => {
    const rtcParam = searchParams.get('rtc')
    if (!rtcParam) return
    const modeParam = searchParams.get('mode')
    const parsed = parseRtcInviteInput(
      `?rtc=${encodeURIComponent(rtcParam)}&mode=${encodeURIComponent(
        modeParam ?? 'sync'
      )}`
    )
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('rtc')
    nextParams.delete('mode')
    setSearchParams(nextParams, { replace: true })

    if (!parsed) return
    if (parsed.mode === 'share') {
      setWebrtcReceiveRoomId(parsed.roomId)
    } else {
      setWebrtcSyncJoinRoomId(parsed.roomId)
      setWebrtcSyncOpen(true)
    }
  }, [searchParams, setSearchParams])

  const sortedProjects = useMemo(
    (): ProjectRecord[] =>
      sortProjectsByGalleryMode(projects, settings.gallerySortMode),
    [projects, settings.gallerySortMode]
  )

  const sortedIds = useMemo(
    () => sortedProjects.map((p) => p.id),
    [sortedProjects]
  )

  const { dragState, getItemProps, shouldSuppressClick } = useLongPressReorder({
    ids: sortedIds,
    enabled: settings.gallerySortMode === 'manual' && sortedProjects.length > 1,
    onReorder: (nextIds) => {
      void reorderProjectsManual(nextIds)
    },
    scrollContainerRef: gridContainerRef,
  })

  const openNewProjectModal = () => {
    setSelectedPaletteId(palettes[0]?.id ?? '')
    setNewModalOpen(true)
    if (tutorialStep === 'gallery-new') {
      setTutorialStep('new-modal-confirm')
    }
  }

  const closeNewProjectModal = () => {
    setNewModalOpen(false)
    if (tutorialStep === 'new-modal-confirm') {
      setTutorialStep('gallery-new')
    }
  }

  const handleCreateArtwork = async () => {
    const chosenPal =
      palettes.find((p) => p.id === selectedPaletteId) ?? palettes[0]
    const w = Math.max(
      MIN_CANVAS_SIZE,
      Math.min(MAX_CANVAS_SIZE, Math.round(newW || 32))
    )
    const h = Math.max(
      MIN_CANVAS_SIZE,
      Math.min(MAX_CANVAS_SIZE, Math.round(newH || 32))
    )
    const title =
      newName.trim() ||
      `${t('untitled')} ${String(projects.length + 1).padStart(2, '0')}`

    const created = await createNewProject(
      {
        name: title,
        width: w,
        height: h,
        palette: {
          name: chosenPal?.name ?? 'Standard',
          colors: chosenPal ? [...chosenPal.colors] : ['#000000', '#FFFFFF'],
          sourcePaletteId: chosenPal?.id,
        },
      },
      db
    )
    await updateSettings({ activeProjectId: created.project.id })
    await refreshProjects()
    setNewModalOpen(false)
    setNewName('')
    if (tutorialStep === 'gallery-new' || tutorialStep === 'new-modal-confirm') {
      setTutorialStep('editor-draw')
    }
    vtNavigate(`/editor/${created.project.id}`)
  }

  const moveManualStep = async (projectId: string, delta: -1 | 1) => {
    const manualList = [...projects].sort((a, b) => a.order - b.order)
    const idx = manualList.findIndex((p) => p.id === projectId)
    const target = idx + delta
    if (idx < 0 || target < 0 || target >= manualList.length) return
    const ids = manualList.map((p) => p.id)
    const [moved] = ids.splice(idx, 1)
    ids.splice(target, 0, moved)
    await updateSettings({ gallerySortMode: 'manual' })
    await reorderProjectsManual(ids)
  }

  const handleBackupNow = async () => {
    const zipBytes = await exportEnvironmentPackZip()
    const blob = new Blob([zipBytes.slice().buffer], { type: 'application/zip' })
    const url = URL.createObjectURL(blob)
    const dateStr = new Date().toISOString().slice(0, 10)
    const a = document.createElement('a')
    a.href = url
    a.download = `dotdot-environment-pack-${dateStr}.zip`
    document.body.appendChild(a)
    a.click()
    a.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 2000)
    await markEnvPackExported()
    showToast(t('toastExportedZip'), 'success')
  }

  const handleRemindLater = async () => {
    await snoozeBackupReminder()
    showToast(t('toastBackupSnoozed'), 'info')
  }

  const sortOptions: Array<{
    value: AppSettings['gallerySortMode']
    label: string
  }> = [
    { value: 'manual', label: t('sortManual') },
    { value: 'newest', label: t('sortNewest') },
    { value: 'oldest', label: t('sortOldest') },
    { value: 'updated', label: t('sortUpdated') },
    { value: 'name', label: t('sortName') },
  ]

  const tileSize: GalleryTileSize = settings.galleryTileSize ?? 'standard'
  const tileSizeOptions: ReadonlyArray<{
    id: GalleryTileSize
    label: string
  }> = [
    { id: 'compact', label: t('galleryTileSizeCompact') },
    { id: 'small', label: t('galleryTileSizeSmall') },
    { id: 'standard', label: t('galleryTileSizeStandard') },
    { id: 'large', label: t('galleryTileSizeLarge') },
  ]

  const galleryGridClasses =
    tileSize === 'compact'
      ? 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2'
      : tileSize === 'small'
        ? 'grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5'
        : tileSize === 'large'
          ? 'grid grid-cols-1 min-[480px]:grid-cols-2 md:grid-cols-3 gap-4'
          : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3'

  const thumbPaddingClass =
    tileSize === 'compact'
      ? 'p-1'
      : tileSize === 'small'
        ? 'p-1.5'
        : tileSize === 'large'
          ? 'p-3.5'
          : 'p-2.5'

  if (!ready) {
    return (
      <div className="h-dvh w-full flex flex-col items-center justify-center gap-3 px-6 bg-[var(--bg-app)]">
        <PixelLoadingIndicator
          label={
            migrationProgress
              ? `${t('migrationRunningTitle')} (${migrationProgress.completedProjects}/${migrationProgress.totalProjects})`
              : t('loading')
          }
        />
        {migrationProgress?.currentProjectName && (
          <span
            className="text-xs text-[var(--text-secondary)] truncate max-w-xs"
            data-testid="migration-progress-project-name"
          >
            {migrationProgress.currentProjectName}
          </span>
        )}
      </div>
    )
  }

  return (
    <ViewTransition>
      <div className="min-h-dvh w-full flex flex-col bg-[var(--bg-app)] pl-safe pr-safe">
        {/* Retro Pixel Header */}
        <header className="sticky top-0 z-20 px-3 sm:px-3.5 py-2.5 pt-safe bg-[var(--bg-surface)] border-b-2 border-[var(--border-pixel)] flex items-center justify-between gap-2 overflow-hidden">
          <div className="flex items-center gap-2 min-w-0 shrink">
            <DotDotAppIcon
              size={30}
              className="border-2 border-[var(--border-pixel)] shrink-0"
              testId="gallery-header-app-icon"
            />
            <div className="flex flex-col justify-center gap-0.5 min-w-0">
              <h1 className="m-0 leading-none flex items-center">
                <span className="sr-only">{t('appName')}</span>
                <DotDotWordmark
                  height={14}
                  color="var(--accent-rose)"
                  className="hidden min-[360px]:block"
                  testId="gallery-header-wordmark"
                />
                <span className="min-[360px]:hidden text-xs font-bold tracking-wide truncate">
                  {t('appName')}
                </span>
              </h1>
              <span className="text-[10px] text-[var(--text-secondary)] leading-none truncate hidden min-[380px]:block">
                {t('galleryTitle')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
            <button
              type="button"
              onClick={() => setCameraCaptureOpen(true)}
              title={t('cameraCaptureMenuBtn')}
              className="pixel-btn pixel-btn-teal min-h-[44px] min-w-[40px] sm:min-w-[44px] px-2 sm:px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              data-testid="gallery-camera-capture-btn"
            >
              <PixelIcon name="camera" size={16} />
              <span className="hidden md:inline whitespace-nowrap">{t('cameraCaptureMenuBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => setImportModalOpen(true)}
              title={t('importArtworkBtn')}
              className="pixel-btn min-h-[44px] min-w-[40px] sm:min-w-[44px] px-2 sm:px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              data-testid="gallery-import-menu-btn"
            >
              <PixelIcon name="upload" size={15} />
              <span className="hidden sm:inline whitespace-nowrap">{t('importArtworkBtn')}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setWebrtcSyncJoinRoomId(null)
                setWebrtcSyncOpen(true)
              }}
              title={t('rtcDeviceSyncBtn')}
              className="pixel-btn min-h-[44px] min-w-[40px] sm:min-w-[44px] px-2 sm:px-2.5 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
              data-testid="gallery-webrtc-sync-btn"
            >
              <PixelIcon name="devices" size={16} />
              <span className="hidden lg:inline whitespace-nowrap">{t('rtcDeviceSyncBtn')}</span>
            </button>

            <VTButtonLink
              to="/settings"
              title={t('navSettings')}
              className="pixel-btn w-[40px] sm:w-[44px] h-[44px] min-w-[40px] sm:min-w-[44px] min-h-[44px] p-0 shrink-0 flex items-center justify-center"
              data-testid="gallery-settings-btn"
            >
              <PixelIcon name="settings" size={18} />
            </VTButtonLink>
          </div>
        </header>

        {/* Section 12: Origin Low-Storage Backup Warning Banner */}
        {lowStorageWarningDue && (
          <section
            className={`mx-3.5 mt-3 max-w-5xl self-center w-[calc(100%-1.75rem)] p-3.5 pixel-card space-y-2.5 ${
              originStorageStatus.level === 'critical'
                ? 'border-[var(--accent-danger)]'
                : 'border-[var(--accent-amber)]'
            }`}
            data-testid="origin-low-storage-banner"
          >
            <div className="flex items-start gap-2.5">
              <PixelIcon
                name="storage"
                size={18}
                className={`${
                  originStorageStatus.level === 'critical'
                    ? 'text-[var(--accent-danger)]'
                    : 'text-[var(--accent-amber)]'
                } mt-0.5 shrink-0`}
              />
              <div className="space-y-1 flex-1 min-w-0">
                <h2 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                  {originStorageStatus.level === 'critical'
                    ? t('originLowStorageCriticalTitle')
                    : t('originLowStorageTitle')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {t('originLowStorageDesc')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleBackupNow()}
                className="pixel-btn pixel-btn-active min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5"
                data-testid="origin-low-storage-backup-btn"
              >
                <PixelIcon name="download" size={14} />
                <span>{t('backupNowBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void snoozeLowStorageWarning()}
                className="pixel-btn min-h-[38px] px-3 text-xs font-bold"
                data-testid="origin-low-storage-snooze-btn"
              >
                {t('originLowStorageSnoozeBtn')}
              </button>
            </div>
          </section>
        )}

        {/* Section 11: Non-intrusive 30-day / 7-day Environment Pack Backup Reminder */}
        {backupReminderDue && (
          <section
            className="mx-3.5 mt-3 max-w-5xl self-center w-[calc(100%-1.75rem)] p-3.5 pixel-card border-[var(--accent-amber)] space-y-2.5"
            data-testid="backup-reminder-banner"
          >
            <div className="flex items-start gap-2.5">
              <PixelIcon
                name="shield"
                size={18}
                className="text-[var(--accent-amber)] mt-0.5 shrink-0"
              />
              <div className="space-y-1 flex-1 min-w-0">
                <h2 className="text-xs sm:text-sm font-bold text-[var(--text-primary)]">
                  {t('backupReminderTitle')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {t('backupReminderDesc')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleBackupNow()}
                className="pixel-btn pixel-btn-active min-h-[38px] px-3 text-xs font-bold flex items-center gap-1.5"
                data-testid="backup-now-btn"
              >
                <PixelIcon name="download" size={14} />
                <span>{t('backupNowBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRemindLater()}
                className="pixel-btn min-h-[38px] px-3 text-xs font-bold"
                data-testid="backup-snooze-btn"
              >
                {t('backupRemindLaterBtn')}
              </button>
            </div>
          </section>
        )}

        {/* Full-Width Primary "新しく描く" Row + Sort & Display Size Controls Row Underneath */}
        <div
          className="px-3.5 py-2.5 space-y-2 max-w-5xl w-full mx-auto"
          data-testid="gallery-toolbar-section"
        >
          <div className="w-full" data-testid="gallery-new-artwork-row">
            <button
              type="button"
              onClick={openNewProjectModal}
              className={`w-full min-h-[46px] px-4 pixel-btn pixel-btn-active text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap ${
                tutorialStep === 'gallery-new' && !newModalOpen
                  ? 'tutorial-spotlight-btn'
                  : ''
              }`}
              data-testid="new-artwork-btn"
            >
              <PixelIcon name="plus" size={16} className="shrink-0" />
              <span className="truncate">{t('newArtwork')}</span>
            </button>
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-2 w-full"
            data-testid="gallery-toolbar-row"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              {sortedProjects.length > 0 && (
                <>
                  <PixelIcon
                    name="sort"
                    size={15}
                    className="text-[var(--text-secondary)] hidden sm:inline-flex shrink-0"
                  />
                  <PixelSelect<AppSettings['gallerySortMode']>
                    value={settings.gallerySortMode}
                    options={sortOptions}
                    onChange={(mode) =>
                      void updateSettings({ gallerySortMode: mode })
                    }
                    ariaLabel={t('sortManual')}
                    className="min-w-[140px] max-w-full"
                    testId="gallery-sort-select"
                  />

                  {settings.gallerySortMode === 'manual' &&
                    sortedProjects.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setReorderMode((v) => !v)}
                        className={`min-h-[36px] px-2.5 text-xs font-bold flex items-center gap-1 shrink-0 ${
                          reorderMode ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
                        }`}
                        data-testid="gallery-toggle-reorder-btn"
                      >
                        <PixelIcon name="move" size={14} className="shrink-0" />
                        <span className="truncate">{t('sortManual')}</span>
                      </button>
                    )}
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 ml-auto">
              {sortedProjects.length > 0 &&
                settings.gallerySortMode === 'manual' && (
                  <span className="text-[11px] text-[var(--text-secondary)] hidden lg:inline">
                    {t('dragReorderHint')}
                  </span>
                )}

              <div
                role="group"
                aria-label={t('galleryTileSizeLabel')}
                className="inline-flex items-center gap-1"
                data-testid="gallery-tile-size-group"
              >
                <PixelIcon
                  name="grid"
                  size={14}
                  className="text-[var(--text-secondary)] mr-0.5 hidden sm:inline-flex shrink-0"
                />
                {tileSizeOptions.map((opt) => {
                  const active = tileSize === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        void updateSettings({ galleryTileSize: opt.id })
                      }
                      aria-pressed={active}
                      title={`${t('galleryTileSizeLabel')}: ${opt.label}`}
                      className={`min-h-[34px] min-w-[34px] px-2 text-xs font-bold ${
                        active ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
                      }`}
                      data-testid={`gallery-tile-size-${opt.id}`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </div>

        {sortedProjects.length === 0 ? (
          <main className="flex-1 flex flex-col items-center justify-center px-6 py-8 pb-24 text-center">
            <div className="pixel-card p-6 sm:p-8 max-w-sm w-full flex flex-col items-center gap-4">
              <DotDotWordmark
                height={20}
                color="var(--accent-rose)"
                testId="empty-gallery-wordmark"
              />
              <PixelEmptyCanvasArt size={108} />
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-[var(--text-primary)]">
                  {t('emptyGalleryTitle')}
                </h2>
                <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                  {t('emptyGalleryDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={openNewProjectModal}
                className={`w-full min-h-[48px] pixel-btn pixel-btn-active text-sm font-bold flex items-center justify-center gap-2 mt-1 ${
                  tutorialStep === 'gallery-new' && !newModalOpen
                    ? 'tutorial-spotlight-btn'
                    : ''
                }`}
                data-testid="empty-create-artwork-btn"
              >
                <PixelIcon name="pen" size={18} className="shrink-0" />
                <span className="truncate">{t('newArtwork')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setWebrtcSyncJoinRoomId(null)
                  setWebrtcSyncOpen(true)
                }}
                className="w-full min-h-[42px] pixel-btn text-xs font-bold flex items-center justify-center gap-1.5 overflow-hidden"
                data-testid="empty-webrtc-sync-btn"
              >
                <PixelIcon name="devices" size={15} className="shrink-0" />
                <span className="truncate">{t('rtcDeviceSyncBtn')}</span>
              </button>

              <a
                href="/about/"
                className="text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 inline-flex items-center gap-1 mt-1"
                data-testid="empty-gallery-about-link"
              >
                <PixelIcon name="doc" size={13} className="shrink-0" />
                <span>{t('aboutLinkLabel')}</span>
              </a>
            </div>
          </main>
        ) : (
          <>
            {/* Image-Centric Artwork Grid -> Tapping opens Viewing Screen `/project/:id`! */}
            <main
              ref={gridContainerRef}
              className="flex-1 px-3 sm:px-4 pb-10 pb-safe max-w-5xl w-full mx-auto"
            >
              <div
                className={galleryGridClasses}
                data-tile-size={tileSize}
                data-testid="gallery-artwork-grid"
              >
                {sortedProjects.map((proj, idx) => {
                  const isActive = proj.id === settings.activeProjectId
                  const isDraggingThis = dragState?.draggingId === proj.id
                  const isDropTarget =
                    dragState !== null &&
                    dragState.overId === proj.id &&
                    dragState.draggingId !== proj.id

                  return (
                    <motion.div
                      key={proj.id}
                      layout={!reducedMotion && dragState === null}
                      initial={
                        reducedMotion
                          ? false
                          : { opacity: 0, y: 10, scale: 0.98 }
                      }
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      whileHover={
                        reducedMotion || dragState !== null
                          ? undefined
                          : { y: -2 }
                      }
                      whileTap={
                        reducedMotion || dragState !== null
                          ? undefined
                          : { scale: 0.98 }
                      }
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : {
                              type: 'spring',
                              stiffness: 460,
                              damping: 32,
                              mass: 0.8,
                            }
                      }
                    >
                      <div
                        {...getItemProps(proj.id)}
                        onClick={() => {
                          if (shouldSuppressClick()) return
                          if (!reorderMode) {
                            void updateSettings({ activeProjectId: proj.id })
                            // Section 10: Always navigate to Project Viewing Screen (`/project/:id`) first!
                            vtNavigate(`/project/${proj.id}`)
                          }
                        }}
                        className={`group relative flex flex-col pixel-card overflow-hidden cursor-pointer select-none ${
                          isDropTarget
                            ? 'outline-2 outline-dashed outline-[var(--accent-teal)]'
                            : isActive
                              ? 'outline-2 outline-offset-2 outline-[var(--accent-primary)]'
                              : ''
                        } ${isDraggingThis ? 'opacity-65' : ''}`}
                        data-testid={`gallery-tile-${proj.id}`}
                      >
                      <div className="aspect-square w-full overflow-hidden">
                        <ViewTransition name={`artwork-${proj.id}`}>
                          <PixelThumbnail
                            pngBytes={proj.thumbnailPng}
                            alt={proj.name}
                            checkerDark={settings.checkerboardDark}
                            transparentBg={true}
                            className={`w-full h-full ${thumbPaddingClass}`}
                          />
                        </ViewTransition>
                      </div>

                      <div
                        className={`${
                          tileSize === 'compact' ? 'px-1.5 py-1' : 'px-2.5 py-1.5'
                        } bg-[var(--bg-surface)] border-t-2 border-[var(--border-pixel)] flex items-center justify-between gap-1`}
                      >
                        <span
                          className={`${
                            tileSize === 'compact' ? 'text-[10px]' : 'text-xs'
                          } font-bold truncate`}
                        >
                          {proj.name}
                        </span>
                        {tileSize !== 'compact' && (
                          <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                            {proj.width}×{proj.height}
                          </span>
                        )}
                      </div>

                      {reorderMode && settings.gallerySortMode === 'manual' && (
                        <div
                          data-no-reorder="true"
                          className="absolute inset-x-1.5 top-1.5 flex items-center justify-between bg-[var(--bg-surface)] border-2 border-[var(--border-pixel)] px-1.5 py-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void moveManualStep(proj.id, -1)}
                            className="pixel-btn min-w-[34px] min-h-[34px] flex items-center justify-center"
                          >
                            <PixelIcon name="arrowLeft" size={14} />
                          </button>
                          <span className="text-xs font-bold">#{idx + 1}</span>
                          <button
                            type="button"
                            disabled={idx === sortedProjects.length - 1}
                            onClick={() => void moveManualStep(proj.id, 1)}
                            className="pixel-btn min-w-[34px] min-h-[34px] flex items-center justify-center"
                          >
                            <PixelIcon name="arrowRight" size={14} />
                          </button>
                        </div>
                      )}
                      </div>
                    </motion.div>
                  )
                })}
              </div>
              <div className="mt-6 pt-3 border-t border-[var(--border-subtle)] flex justify-center">
                <a
                  href="/about/"
                  className="text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] underline underline-offset-4 inline-flex items-center gap-1.5"
                  data-testid="gallery-footer-about-link"
                >
                  <PixelIcon name="doc" size={13} className="shrink-0" />
                  <span>{t('aboutLinkLabel')}</span>
                </a>
              </div>
            </main>
          </>
        )}

        {/* New Artwork Creation Modal (Unified 5 Standard + Custom Presets!) */}
        <Modal
          open={newModalOpen}
          title={t('newArtwork')}
          onClose={closeNewProjectModal}
          maxWidthClass="max-w-md"
        >
          <div className="space-y-4" data-testid="new-artwork-modal-form">
            <button
              type="button"
              onClick={() => {
                setNewModalOpen(false)
                setCameraCaptureOpen(true)
              }}
              className="w-full min-h-[40px] px-3 pixel-btn pixel-btn-teal text-xs font-bold flex items-center justify-center gap-2"
              data-testid="new-modal-open-camera-btn"
            >
              <PixelIcon name="camera" size={15} />
              <span>{t('cameraCaptureMenuBtn')}</span>
            </button>

            <label className="block space-y-1">
              <span className="text-xs font-bold text-[var(--text-secondary)]">
                {t('artworkName')}
              </span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={`${t('untitled')} ${String(projects.length + 1).padStart(2, '0')}`}
                className="w-full min-h-[42px] px-3 text-sm pixel-input"
                data-testid="new-project-name-input"
              />
            </label>

            {/* Section 4-8: Independent Width & Height PixelSliders (1-256px with +-1 step buttons & live numeric display) */}
            <div className="space-y-3 p-3 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-secondary)]">
                    {t('widthPx')}:{' '}
                    <strong className="text-[var(--text-primary)]">{newW}px</strong>
                  </span>
                  <input
                    type="number"
                    min={MIN_CANVAS_SIZE}
                    max={MAX_CANVAS_SIZE}
                    value={newW}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isNaN(v)) {
                        setNewW(
                          Math.max(MIN_CANVAS_SIZE, Math.min(MAX_CANVAS_SIZE, Math.round(v)))
                        )
                      }
                    }}
                    className="w-20 min-h-[34px] px-2 text-xs font-bold text-right pixel-input"
                    data-testid="new-project-width-input"
                  />
                </div>
                <PixelSlider
                  min={MIN_CANVAS_SIZE}
                  max={MAX_CANVAS_SIZE}
                  step={1}
                  value={newW}
                  unit="px"
                  ariaLabel={t('widthPx')}
                  onChange={setNewW}
                  testId="new-project-width-slider"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-secondary)]">
                    {t('heightPx')}:{' '}
                    <strong className="text-[var(--text-primary)]">{newH}px</strong>
                  </span>
                  <input
                    type="number"
                    min={MIN_CANVAS_SIZE}
                    max={MAX_CANVAS_SIZE}
                    value={newH}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      if (!Number.isNaN(v)) {
                        setNewH(
                          Math.max(MIN_CANVAS_SIZE, Math.min(MAX_CANVAS_SIZE, Math.round(v)))
                        )
                      }
                    }}
                    className="w-20 min-h-[34px] px-2 text-xs font-bold text-right pixel-input"
                    data-testid="new-project-height-input"
                  />
                </div>
                <PixelSlider
                  min={MIN_CANVAS_SIZE}
                  max={MAX_CANVAS_SIZE}
                  step={1}
                  value={newH}
                  unit="px"
                  ariaLabel={t('heightPx')}
                  onChange={setNewH}
                  testId="new-project-height-slider"
                />
              </div>
            </div>

            <CanvasSizePresetsPicker
              selectedWidth={newW}
              selectedHeight={newH}
              onSelectDimensions={(w, h) => {
                setNewW(w)
                setNewH(h)
              }}
            />

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-[var(--text-secondary)]">
                {t('selectInitialPalette')}
              </span>
              <div className="space-y-1.5 max-h-40 overflow-y-auto p-2 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
                {palettes.map((pal) => {
                  const active = pal.id === selectedPaletteId
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      onClick={() => setSelectedPaletteId(pal.id)}
                      className={`w-full p-2 flex items-center justify-between gap-2 text-left border-2 cursor-pointer ${
                        active
                          ? 'bg-[var(--bg-panel)] border-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-pixel)]'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {active && (
                          <PixelIcon
                            name="check"
                            size={12}
                            className="text-[var(--accent-primary)]"
                          />
                        )}
                        <span className="text-xs font-bold truncate">{pal.name}</span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {pal.colors.slice(0, 8).map((hex, i) => (
                          <span
                            key={i}
                            style={{ backgroundColor: hex }}
                            className="w-3.5 h-3.5 border border-[var(--border-pixel)]"
                          />
                        ))}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="sticky bottom-0 -mx-1 px-1 pt-2 pb-0.5 bg-[var(--bg-panel)] border-t-2 border-[var(--border-subtle)] flex gap-2.5 z-10">
              <button
                type="button"
                onClick={() => void handleCreateArtwork()}
                className={`flex-1 min-h-[48px] pixel-btn pixel-btn-active text-sm font-bold flex items-center justify-center gap-2 ${
                  tutorialStep === 'new-modal-confirm'
                    ? 'tutorial-spotlight-btn'
                    : ''
                }`}
                data-testid="confirm-create-artwork-btn"
              >
                <PixelIcon name="pen" size={18} className="shrink-0" />
                <span className="truncate">{t('create')}</span>
              </button>
              <button
                type="button"
                onClick={closeNewProjectModal}
                className="min-h-[48px] px-4 pixel-btn text-xs font-bold shrink-0"
              >
                {t('cancel')}
              </button>
            </div>
          </div>
        </Modal>

        {tutorialStep === 'new-modal-confirm' && newModalOpen && (
          <TutorialGuideCard
            stepNumber={2}
            totalSteps={4}
            title={t('tutorialStep2Title')}
            description={t('tutorialStep2Desc')}
            primaryLabel={t('create')}
            onPrimary={() => void handleCreateArtwork()}
            onSkip={() => void skipTutorial()}
            primaryTestId="tutorial-step2-create-btn"
            positionClass="fixed top-2 left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] z-[80] pt-safe"
            spotlightSelector={[
              '[data-testid="new-artwork-modal-form"]',
              '[data-testid="confirm-create-artwork-btn"]',
            ]}
            spotlightPadding={6}
            spotlightZIndexClass="z-[55]"
            spotlightTestId="tutorial-modal-spotlight-backdrop"
            extraBannerTestId="tutorial-new-modal-banner"
          />
        )}

        {tutorialStep === 'gallery-new' && !newModalOpen && (
          <TutorialGuideCard
            stepNumber={1}
            totalSteps={4}
            title={t('tutorialStep1Title')}
            description={t('tutorialStep1Desc')}
            primaryLabel={t('newArtwork')}
            onPrimary={openNewProjectModal}
            onSkip={() => void skipTutorial()}
            primaryTestId="tutorial-step1-open-new-btn"
            spotlightSelector={[
              '[data-testid="new-artwork-btn"]',
              '[data-testid="empty-create-artwork-btn"]',
            ]}
          />
        )}

        {importModalOpen && (
          <Suspense fallback={null}>
            <UnifiedImportModal
              open={importModalOpen}
              onClose={() => setImportModalOpen(false)}
              checkerDark={settings.checkerboardDark}
              onCreatedProject={async (proj, kind) => {
                await refreshProjects()
                if (kind === 'gif') {
                  showToast(t('toastImportedGif'), 'success')
                } else if (kind === 'aseprite') {
                  showToast(t('toastImportedAseprite'), 'success')
                } else if (kind === 'dotdot') {
                  showToast('.dotdot ファイルを読み込みました', 'success')
                } else {
                  showToast(t('importPngSuccessProject'), 'success')
                }
                vtNavigate(`/editor/${proj.id}`)
              }}
              onError={(msg) => showToast(msg, 'error')}
            />
          </Suspense>
        )}

        {cameraCaptureOpen && (
          <Suspense fallback={null}>
            <CameraCaptureModal
              open={cameraCaptureOpen}
              onClose={() => setCameraCaptureOpen(false)}
              palettes={palettes}
              checkerDark={settings.checkerboardDark}
              onCreatedProject={async (proj) => {
                await refreshProjects()
                showToast(t('toastCapturedCameraArtwork'), 'success')
                vtNavigate(`/editor/${proj.id}`)
              }}
              onError={(msg) => showToast(msg, 'error')}
            />
          </Suspense>
        )}

        {webrtcSyncOpen && (
          <Suspense fallback={null}>
            <WebRtcSyncModal
              open={webrtcSyncOpen}
              onClose={() => {
                setWebrtcSyncOpen(false)
                setWebrtcSyncJoinRoomId(null)
              }}
              initialJoinRoomId={webrtcSyncJoinRoomId}
              onOpenProject={(pid) => {
                void updateSettings({ activeProjectId: pid })
                vtNavigate(`/project/${pid}`)
              }}
            />
          </Suspense>
        )}

        {webrtcReceiveRoomId && (
          <Suspense fallback={null}>
            <WebRtcShareModal
              open={Boolean(webrtcReceiveRoomId)}
              onClose={() => setWebrtcReceiveRoomId(null)}
              role="receiver"
              initialRoomId={webrtcReceiveRoomId ?? undefined}
              onOpenReceivedProject={(proj) => {
                void updateSettings({ activeProjectId: proj.id })
                vtNavigate(`/project/${proj.id}`)
              }}
            />
          </Suspense>
        )}
      </div>
    </ViewTransition>
  )
}

import { ViewTransition, useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router'
import { AnimatePresence, motion } from 'motion/react'
import type {
  PcPanelMode,
  PcPreviewScale,
  PcWorkspaceLayout,
  ToolId,
} from '../types'
import { normalizePcWorkspaceLayout } from '../db/database'
import {
  matchShortcutAction,
  normalizeKeyboardShortcuts,
} from '../utils/keyboardShortcuts'
import { useApp } from '../state/AppContext'
import { useI18n } from '../i18n/I18nContext'
import { useEditorController } from '../state/useEditorController'
import { InteractiveViewport } from '../components/editor/InteractiveViewport'
import { DrawButton } from '../components/editor/DrawButton'
import {
  ActiveMoveBar,
  FloatingTransformBar,
  MultiRowToolGrid,
  PaletteBar,
  SelectionReadyBar,
  ToolDetailPopover,
} from '../components/editor/ToolPanels'
import { PaletteSheet } from '../components/editor/PaletteSheet'
import { LayerPanelContent, LayerSheet } from '../components/editor/LayerSheet'
import { TimelinePanel } from '../components/editor/TimelinePanel'
import { ExportSpriteSheetModal } from '../components/editor/ExportSpriteSheetModal'
import { GlobalEditorSettingsModal } from '../components/editor/GlobalEditorSettingsModal'
import { CanvasResizeModal } from '../components/editor/EditorModals'
import { KeyboardShortcutsModal } from '../components/editor/KeyboardShortcutsModal'
import {
  PcDockablePanel,
  PcLivePreviewContent,
} from '../components/editor/PcWorkspacePanels'
import {
  UnifiedExportModal,
  type UnifiedExportMode,
} from '../components/editor/UnifiedExportModal'
import { ExportDotdotModal } from '../components/common/AsepriteModals'
import { WebRtcShareModal } from '../components/common/WebRtcShareModal'
import { TutorialGuideCard } from '../components/common/TutorialGuideCard'
import {
  detectInitialInputModality,
  type InputModality,
} from '../utils/inputDetect'
import { PixelIcon, PixelLoadingIndicator } from '../components/common/PixelIcon'
import { PixelThumbnail } from '../components/common/PixelThumbnail'
import { PixelCheckbox } from '../components/common/PixelCheckbox'
import {
  useViewTransitionNavigate,
  VTButtonLink,
} from '../components/common/ViewTransitionNav'

export function EditorPage() {
  const { id: routeProjectId } = useParams<{ id?: string }>()
  const {
    ready,
    projects,
    settings,
    reducedMotion,
    palettes,
    sharedClipboard,
    setSharedClipboard,
    tutorialStep,
    setTutorialStep,
    skipTutorial,
    completeTutorial,
    updateSettings,
    refreshProjects,
    addLibraryPalette,
    showToast,
  } = useApp()
  const { t } = useI18n()
  const vtNavigate = useViewTransitionNavigate()

  const targetProjectId = routeProjectId ?? settings.activeProjectId

  const [optionsOpen, setOptionsOpen] = useState(false)
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [layersOpen, setLayersOpen] = useState(false)
  const [resizeOpen, setResizeOpen] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportMode, setExportMode] = useState<UnifiedExportMode>('still')
  const [exportSpriteOpen, setExportSpriteOpen] = useState(false)
  const [exportDotdotOpen, setExportDotdotOpen] = useState(false)
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false)
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false)
  const [webrtcShareOpen, setWebrtcShareOpen] = useState(false)
  const [previewFlipX, setPreviewFlipX] = useState(false)
  const [previewFlipY, setPreviewFlipY] = useState(false)
  const [workspaceTab, setWorkspaceTab] = useState<'tools' | 'frames'>('tools')
  const [inputModality, setInputModality] = useState<InputModality>(() =>
    detectInitialInputModality()
  )
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return window.innerWidth >= 900
  })
  const workspaceMainRef = useRef<HTMLElement | null>(null)
  const [loadWarningDismissed, setLoadWarningDismissed] = useState(false)
  const [fitTrigger, setFitTrigger] = useState(0)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')

  useEffect(() => {
    setPreviewFlipX(false)
    setPreviewFlipY(false)
  }, [targetProjectId])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const checkViewport = () => {
      setIsDesktopViewport(window.innerWidth >= 900)
    }
    checkViewport()
    window.addEventListener('resize', checkViewport)
    return () => window.removeEventListener('resize', checkViewport)
  }, [])

  const pcWorkspace: PcWorkspaceLayout = normalizePcWorkspaceLayout(
    settings.pcWorkspace
  )
  const keyboardShortcuts = normalizeKeyboardShortcuts(
    settings.keyboardShortcuts
  )

  const updatePcLayersPanel = useCallback(
    (patch: Partial<PcWorkspaceLayout['layersPanel']>) => {
      const current = normalizePcWorkspaceLayout(settings.pcWorkspace)
      void updateSettings({
        pcWorkspace: {
          ...current,
          layersPanel: {
            ...current.layersPanel,
            ...patch,
          },
        },
      })
    },
    [settings.pcWorkspace, updateSettings]
  )

  const updatePcPreviewPanel = useCallback(
    (patch: Partial<PcWorkspaceLayout['previewPanel']>) => {
      const current = normalizePcWorkspaceLayout(settings.pcWorkspace)
      void updateSettings({
        pcWorkspace: {
          ...current,
          previewPanel: {
            ...current.previewPanel,
            ...patch,
          },
        },
      })
    },
    [settings.pcWorkspace, updateSettings]
  )

  const togglePcLayersPanel = useCallback(() => {
    const current = normalizePcWorkspaceLayout(settings.pcWorkspace)
    const nextMode: PcPanelMode =
      current.layersPanel.mode === 'hidden' ? 'dock-right' : 'hidden'
    updatePcLayersPanel({ mode: nextMode })
  }, [settings.pcWorkspace, updatePcLayersPanel])

  const togglePcPreviewPanel = useCallback(() => {
    const current = normalizePcWorkspaceLayout(settings.pcWorkspace)
    const nextMode: PcPanelMode =
      current.previewPanel.mode === 'hidden' ? 'floating' : 'hidden'
    updatePcPreviewPanel({ mode: nextMode })
  }, [settings.pcWorkspace, updatePcPreviewPanel])

  const editor = useEditorController({
    projectId: targetProjectId,
    historyLimit: settings.historyLimit,
    soundEnabled: settings.soundEnabled,
    defaultSymmetryMode: settings.defaultSymmetryMode,
    defaultSeamlessWrapMode: settings.defaultSeamlessWrapMode,
    defaultTilePreviewGrid: settings.defaultTilePreviewGrid,
    preferredSelectType: settings.preferredSelectTypeCustomized
      ? settings.preferredSelectType
      : 'wand',
    onSelectTypeChanged: (nextType) => {
      void updateSettings({
        preferredSelectType: nextType,
        preferredSelectTypeCustomized: true,
      })
    },
    sharedClipboard,
    onUpdateSharedClipboard: setSharedClipboard,
    onSaved: () => {
      void refreshProjects()
    },
    onQuotaTrimmed: () => {
      showToast(t('toastQuotaTrimmed'), 'warning')
    },
    onSaveError: () => {
      showToast(t('toastSaveError'), 'error')
    },
    onColorPicked: (isTransparent) => {
      showToast(
        isTransparent ? t('toastTransparentPicked') : t('toastColorPicked'),
        'info'
      )
    },
  })

  const activeWorkspaceTab: 'tools' | 'frames' = workspaceTab
  const isInlineLayersTabActive =
    activeWorkspaceTab === 'frames' && editor.timeline.frames.length <= 1

  // Reset unapplied ToolDetailPopover scale preview whenever the popover closes
  useEffect(() => {
    if (!optionsOpen) {
      editor.setPopoverPreviewScalePct(100)
    }
  }, [optionsOpen, editor.setPopoverPreviewScalePct])
  const isPcLayersPanelVisible =
    isDesktopViewport &&
    pcWorkspace.layersPanel.mode !== 'hidden' &&
    !isInlineLayersTabActive

  useEffect(() => {
    if (routeProjectId && settings.activeProjectId !== routeProjectId) {
      void updateSettings({ activeProjectId: routeProjectId })
    }
  }, [routeProjectId, settings.activeProjectId, updateSettings])

  useEffect(() => {
    if (editor.project) {
      setTitleDraft(editor.project.name)
    }
  }, [editor.project?.id, editor.project?.name])

  // Auto-advance interactive tutorial from Step 3 (`editor-draw`) -> Step 4 (`editor-export`) as soon as the user draws their first pixel!
  useEffect(() => {
    if (tutorialStep === 'editor-draw' && editor.undoCount > 0) {
      setTutorialStep('editor-export')
    }
  }, [tutorialStep, editor.undoCount, setTutorialStep])

  const handleTapTool = (clickedTool: ToolId) => {
    setHeaderMenuOpen(false)
    if (clickedTool === editor.tool) {
      setOptionsOpen((prev) => !prev)
    } else {
      setOptionsOpen(false)
      editor.selectTool(clickedTool)
    }
  }

  // PC Customizable Keyboard Shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const tag = target?.tagName
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return
      }
      // Pause global editor shortcuts while any modal dialog is open
      if (
        paletteOpen ||
        layersOpen ||
        resizeOpen ||
        exportOpen ||
        exportSpriteOpen ||
        exportDotdotOpen ||
        globalSettingsOpen ||
        shortcutsModalOpen ||
        webrtcShareOpen
      ) {
        return
      }

      if (e.key === 'Enter') {
        if (editor.moveSession) {
          e.preventDefault()
          editor.commitActiveMove()
          return
        }
        if (editor.floatingShape) {
          e.preventDefault()
          editor.commitFloatingShape()
          return
        }
      }
      if (e.key === 'Escape') {
        setOptionsOpen(false)
        setHeaderMenuOpen(false)
        editor.cancelMultiStep()
        return
      }

      const action = matchShortcutAction(e, keyboardShortcuts)
      if (!action) return

      e.preventDefault()
      switch (action) {
        case 'toolPen':
          handleTapTool('pen')
          break
        case 'toolEraser':
          handleTapTool('eraser')
          break
        case 'toolFill':
          handleTapTool('fill')
          break
        case 'toolLine':
          handleTapTool('line')
          break
        case 'toolShape':
          handleTapTool('shape')
          break
        case 'toolSelect':
          handleTapTool('select')
          break
        case 'toolEyedropper':
          handleTapTool('eyedropper')
          break
        case 'undo':
          editor.undo()
          break
        case 'redo':
          editor.redo()
          break
        case 'fitScreen':
          setFitTrigger((c) => c + 1)
          break
        case 'toggleGrid':
          void updateSettings({ showGrid: !settings.showGrid })
          break
        case 'toggleGrayscale':
          void updateSettings({
            grayscalePreview: !settings.grayscalePreview,
          })
          break
        case 'flipPreviewH':
          setPreviewFlipX((v) => !v)
          break
        case 'flipPreviewV':
          setPreviewFlipY((v) => !v)
          break
        case 'toggleLayersPanel':
          if (isDesktopViewport) {
            togglePcLayersPanel()
          } else {
            setLayersOpen((v) => !v)
          }
          break
        case 'togglePreviewPanel':
          if (isDesktopViewport) {
            togglePcPreviewPanel()
          }
          break
        case 'openPalette':
          setOptionsOpen(false)
          setPaletteOpen((prevOpen) => {
            if (prevOpen) {
              editor.commitPaletteEditSession()
            } else {
              editor.beginPaletteEditSession()
            }
            return !prevOpen
          })
          break
        case 'prevFrame':
          editor.stepFrame(-1)
          break
        case 'nextFrame':
          editor.stepFrame(1)
          break
        case 'playPause':
          editor.togglePlay()
          break
        case 'toggleOnionSkin':
          editor.updateOnionSkin({ enabled: !editor.onionSkin.enabled })
          break
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    editor,
    exportDotdotOpen,
    exportOpen,
    exportSpriteOpen,
    globalSettingsOpen,
    isDesktopViewport,
    keyboardShortcuts,
    layersOpen,
    paletteOpen,
    resizeOpen,
    settings.grayscalePreview,
    settings.showGrid,
    shortcutsModalOpen,
    togglePcLayersPanel,
    togglePcPreviewPanel,
    updateSettings,
  ])

  const summaryProject = targetProjectId
    ? projects.find((p) => p.id === targetProjectId) ?? null
    : null

  if (!ready || editor.loading) {
    if (summaryProject) {
      return (
        <ViewTransition>
          <div className="h-dvh w-full flex flex-col bg-[var(--bg-app)] overflow-hidden select-none pl-safe pr-safe">
            <header className="relative flex items-center justify-between gap-2 px-2.5 py-1.5 pt-safe bg-[var(--bg-surface)] border-b-2 border-[var(--border-pixel)] shrink-0 z-30">
              <VTButtonLink
                to="/"
                title={t('navGallery')}
                className="pixel-btn min-h-[44px] min-w-[44px] px-2.5 flex items-center gap-1.5 text-xs font-bold shrink-0"
              >
                <PixelIcon name="back" size={16} />
                <span>{t('back')}</span>
              </VTButtonLink>
              <div className="flex-1 min-w-0 flex items-center justify-center">
                <span className="text-xs sm:text-sm font-bold truncate">
                  {summaryProject.name}
                </span>
              </div>
              <div className="min-w-[44px] min-h-[44px]" aria-hidden="true" />
            </header>
            <main className="flex-1 min-h-0 flex items-center justify-center bg-[var(--canvas-well)] p-6">
              <ViewTransition name={`artwork-${summaryProject.id}`}>
                <div className="w-64 h-64 max-w-[75vw] max-h-[55dvh] flex items-center justify-center">
                  <PixelThumbnail
                    pngBytes={summaryProject.thumbnailPng}
                    alt={summaryProject.name}
                    checkerDark={settings.checkerboardDark}
                    className="w-full h-full"
                  />
                </div>
              </ViewTransition>
            </main>
          </div>
        </ViewTransition>
      )
    }

    return (
      <div className="h-dvh w-full flex items-center justify-center bg-[var(--bg-app)]">
        <PixelLoadingIndicator label={t('loading')} />
      </div>
    )
  }

  if (!editor.project) {
    return (
      <div className="h-dvh w-full flex flex-col items-center justify-center gap-4 p-6 bg-[var(--bg-app)]">
        <p className="text-sm font-bold text-[var(--text-secondary)]">
          {t('emptyGalleryTitle')}
        </p>
        <VTButtonLink
          to="/"
          className="min-h-[48px] px-6 pixel-btn pixel-btn-active text-sm font-bold flex items-center gap-2"
        >
          <PixelIcon name="gallery" size={18} />
          <span>{t('navGallery')}</span>
        </VTButtonLink>
      </div>
    )
  }

  return (
    <ViewTransition>
      <div className="h-dvh w-full flex flex-col bg-[var(--bg-app)] overflow-hidden select-none pl-safe pr-safe">
        {/* Minimal Focused Header */}
        <header className="relative flex items-center justify-between gap-2 px-2.5 py-1.5 pt-safe bg-[var(--bg-surface)] border-b-2 border-[var(--border-pixel)] shrink-0 z-30">
          <VTButtonLink
            to="/"
            title={t('navGallery')}
            className="pixel-btn min-h-[44px] min-w-[44px] px-2.5 flex items-center gap-1.5 text-xs font-bold shrink-0"
            data-testid="nav-gallery-btn"
          >
            <PixelIcon name="back" size={16} />
            <span>{t('back')}</span>
          </VTButtonLink>

          {/* Artwork Title */}
          <div className="flex-1 min-w-0 flex items-center justify-center">
            {editingTitle ? (
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  setEditingTitle(false)
                  editor.renameProject(titleDraft)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    setEditingTitle(false)
                    editor.renameProject(titleDraft)
                  } else if (e.key === 'Escape') {
                    setEditingTitle(false)
                    setTitleDraft(editor.project!.name)
                  }
                }}
                className="w-40 sm:w-56 min-h-[36px] px-2 text-xs font-bold text-center pixel-input"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                className="min-h-[38px] px-2 text-xs sm:text-sm font-bold truncate max-w-[180px] sm:max-w-[280px] flex items-center gap-1.5 cursor-pointer hover:text-[var(--accent-primary)]"
                title={t('rename')}
              >
                <span className="truncate">{editor.project.name}</span>
                <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                  [{editor.project.width}×{editor.project.height}
                  {editor.timeline.frames.length > 1
                    ? ` · ${editor.timeline.frames.length}f`
                    : ''}
                  ]
                </span>
              </button>
            )}
          </div>

          {/* PC Quick Workspace Toggles (Layers / Live Preview / Shortcuts — visible on desktop >=900px) */}
          {isDesktopViewport && (
            <div
              className="flex items-center gap-1 shrink-0"
              data-testid="pc-header-workspace-bar"
            >
              <button
                type="button"
                onClick={togglePcPreviewPanel}
                aria-pressed={pcWorkspace.previewPanel.mode !== 'hidden'}
                title={`${t('pcPreviewBtnLabel')} (${keyboardShortcuts.togglePreviewPanel || '—'})`}
                className={`min-h-[38px] px-2.5 flex items-center gap-1.5 text-xs font-bold ${
                  pcWorkspace.previewPanel.mode !== 'hidden'
                    ? 'pixel-btn pixel-btn-teal'
                    : 'pixel-btn'
                }`}
                data-testid="pc-toggle-preview-btn"
              >
                <PixelIcon name="eye" size={14} />
                <span className="hidden lg:inline">{t('pcPreviewBtnLabel')}</span>
              </button>

              <button
                type="button"
                onClick={togglePcLayersPanel}
                aria-pressed={pcWorkspace.layersPanel.mode !== 'hidden'}
                title={`${t('pcLayersBtnLabel')} (${keyboardShortcuts.toggleLayersPanel || '—'})`}
                className={`min-h-[38px] px-2.5 flex items-center gap-1.5 text-xs font-bold ${
                  pcWorkspace.layersPanel.mode !== 'hidden'
                    ? 'pixel-btn pixel-btn-active'
                    : 'pixel-btn'
                }`}
                data-testid="pc-toggle-layers-btn"
              >
                <PixelIcon name="layers" size={14} />
                <span className="hidden lg:inline">
                  {t('pcLayersBtnLabel')} ({editor.layers.length})
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setHeaderMenuOpen(false)
                  setShortcutsModalOpen(true)
                }}
                title={t('sectionKeyboardShortcuts')}
                className="pixel-btn min-h-[38px] px-2.5 flex items-center gap-1.5 text-xs font-bold"
                data-testid="pc-open-shortcuts-btn"
              >
                <PixelIcon name="edit" size={14} />
                <span className="hidden xl:inline">
                  {t('pcShortcutsBtnLabel')}
                </span>
              </button>
            </div>
          )}

          {/* Compact Auxiliary Menu Button */}
          <button
            type="button"
            onClick={() => setHeaderMenuOpen((v) => !v)}
            aria-expanded={headerMenuOpen}
            title={t('menu')}
            className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1 text-xs font-bold shrink-0 ${
              headerMenuOpen ? 'pixel-btn pixel-btn-active' : 'pixel-btn'
            } ${tutorialStep === 'editor-export' ? 'tutorial-spotlight-btn' : ''}`}
            data-testid="editor-menu-btn"
          >
            <PixelIcon name="menu" size={18} />
          </button>

          {/* Auxiliary Menu Popover */}
          <AnimatePresence>
            {headerMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-20"
                  onClick={() => setHeaderMenuOpen(false)}
                />
                <motion.div
                  initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                  transition={{ duration: reducedMotion ? 0 : 0.1 }}
                  className="absolute right-2.5 top-full mt-1.5 z-30 w-64 max-w-[calc(100vw-1.25rem)] pixel-panel p-2 space-y-1.5 overflow-hidden"
                  data-testid="editor-menu-popover"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setFitTrigger((c) => c + 1)
                      setHeaderMenuOpen(false)
                    }}
                    title={t('fitScreen')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                  >
                    <PixelIcon name="fit" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('fitScreen')}</span>
                  </button>

                  <div className="px-1 py-0.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
                    <PixelCheckbox
                      checked={settings.showGrid}
                      onChange={(next) => void updateSettings({ showGrid: next })}
                      label={t('gridToggle')}
                      testId="menu-grid-checkbox"
                    />
                  </div>

                  <div className="px-1 py-0.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)]">
                    <PixelCheckbox
                      checked={Boolean(settings.grayscalePreview)}
                      onChange={(next) =>
                        void updateSettings({ grayscalePreview: next })
                      }
                      label={t('grayscalePreviewToggleBtn')}
                      testId="menu-grayscale-checkbox"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      setResizeOpen(true)
                    }}
                    className="w-full min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left"
                    data-testid="canvas-resize-btn"
                  >
                    <PixelIcon name="resize" size={16} />
                    <span>
                      {t('canvasSizeMenu')} ({editor.project.width}×{editor.project.height})
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      setExportMode(
                        editor.timeline.frames.length >= 2
                          ? 'animation'
                          : 'still'
                      )
                      setExportOpen(true)
                    }}
                    className={`w-full min-w-0 min-h-[42px] px-3 pixel-btn pixel-btn-teal flex items-center gap-2 text-xs font-bold text-left overflow-hidden ${
                      tutorialStep === 'editor-export'
                        ? 'tutorial-spotlight-btn'
                        : ''
                    }`}
                    data-testid="editor-export-btn"
                  >
                    <PixelIcon
                      name={
                        editor.timeline.frames.length >= 2 ? 'film' : 'download'
                      }
                      size={16}
                      className="shrink-0"
                    />
                    <span className="truncate min-w-0">
                      {editor.timeline.frames.length >= 2
                        ? t('exportAnimationBtn')
                        : t('exportImageBtn')}
                    </span>
                  </button>

                  {editor.timeline.frames.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false)
                        setExportMode('current-frame')
                        setExportOpen(true)
                      }}
                      title={t('exportCurrentFrameBtn')}
                      className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                      data-testid="editor-export-current-frame-btn"
                    >
                      <PixelIcon name="download" size={16} className="shrink-0" />
                      <span className="truncate min-w-0">{t('exportCurrentFrameBtn')}</span>
                    </button>
                  )}

                  {editor.timeline.frames.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setHeaderMenuOpen(false)
                        setExportSpriteOpen(true)
                      }}
                      title={t('exportSpriteSheet')}
                      className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                      data-testid="editor-export-spritesheet-btn"
                    >
                      <PixelIcon name="sheet" size={16} className="shrink-0" />
                      <span className="truncate min-w-0">{t('exportSpriteSheet')}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      setExportDotdotOpen(true)
                    }}
                    title={t('exportDotdot')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                    data-testid="editor-export-dotdot-btn"
                  >
                    <PixelIcon name="download" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('exportDotdot')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      setWebrtcShareOpen(true)
                    }}
                    title={t('rtcShareArtworkBtn')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn pixel-btn-teal flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                    data-testid="editor-webrtc-share-btn"
                  >
                    <PixelIcon name="qr" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('rtcShareArtworkBtn')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      vtNavigate(`/project/${editor.project!.id}`)
                    }}
                    title={t('artworkDetail')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                    data-testid="editor-view-detail-btn"
                  >
                    <PixelIcon name="gallery" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('artworkDetail')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      setShortcutsModalOpen(true)
                    }}
                    title={t('sectionKeyboardShortcuts')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                    data-testid="menu-open-shortcuts-btn"
                  >
                    <PixelIcon name="edit" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('sectionKeyboardShortcuts')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaderMenuOpen(false)
                      vtNavigate('/settings')
                    }}
                    title={t('navSettings')}
                    className="w-full min-w-0 min-h-[42px] px-3 pixel-btn flex items-center gap-2 text-xs font-bold text-left overflow-hidden"
                    data-testid="nav-settings-btn"
                  >
                    <PixelIcon name="settings" size={16} className="shrink-0" />
                    <span className="truncate min-w-0">{t('navSettings')}</span>
                  </button>
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </header>

        {/* Non-Blocking Load Warning Banner */}
        {editor.loadEstimate &&
          editor.loadEstimate.level !== 'normal' &&
          !loadWarningDismissed && (
            <div
              className="px-3 py-1 bg-[var(--bg-elevated)] border-b-2 border-[var(--accent-amber)] flex items-center justify-between gap-2 text-[11px] shrink-0 z-20"
              data-testid="project-load-warning-banner"
            >
              <span className="font-bold text-[var(--text-primary)] truncate">
                {editor.loadEstimate.level === 'high'
                  ? t('loadWarningHeavy')
                  : t('loadWarningCaution')}
              </span>
              <button
                type="button"
                onClick={() => setLoadWarningDismissed(true)}
                className="pixel-btn px-1.5 py-0.5 text-[10px] font-bold shrink-0"
              >
                {t('close')}
              </button>
            </div>
          )}

        {/* 1. Large Expansive Always-Visible Canvas + Dockable / Floating PC Workspace Panels */}
        <main
          ref={workspaceMainRef}
          className="flex-1 min-h-0 relative flex overflow-hidden"
          onPointerDown={() => {
            if (headerMenuOpen) setHeaderMenuOpen(false)
          }}
          data-testid="editor-workspace-main"
        >
          {/* Left Docked PC Panels (if any) */}
          {isDesktopViewport &&
            pcWorkspace.previewPanel.mode === 'dock-left' && (
              <PcDockablePanel
                panelId="preview"
                title={t('pcPreviewPanelTitle')}
                icon="eye"
                mode={pcWorkspace.previewPanel.mode}
                floatX={pcWorkspace.previewPanel.floatX}
                floatY={pcWorkspace.previewPanel.floatY}
                width={pcWorkspace.previewPanel.width}
                minWidth={180}
                maxWidth={380}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcPreviewPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcPreviewPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcPreviewPanel({ width })}
                testId="pc-preview-panel"
              >
                <PcLivePreviewContent
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  compositedBuffer={editor.compositedBuffer}
                  checkerDark={settings.checkerboardDark}
                  previewFlipX={previewFlipX}
                  previewFlipY={previewFlipY}
                  grayscalePreview={Boolean(settings.grayscalePreview)}
                  scale={pcWorkspace.previewPanel.scale}
                  onChangeScale={(scale: PcPreviewScale) =>
                    updatePcPreviewPanel({ scale })
                  }
                  isPlaying={editor.isPlaying}
                  frameCount={editor.timeline.frames.length}
                  activeFrameNumber={Math.max(
                    1,
                    editor.timeline.frames.findIndex(
                      (f) => f.id === editor.timeline.activeFrameId
                    ) + 1
                  )}
                  onTogglePlay={editor.togglePlay}
                />
              </PcDockablePanel>
            )}

          {isPcLayersPanelVisible &&
            pcWorkspace.layersPanel.mode === 'dock-left' && (
              <PcDockablePanel
                panelId="layers"
                title={`${t('layersTitle')} (${editor.layers.length})`}
                icon="layers"
                mode={pcWorkspace.layersPanel.mode}
                floatX={pcWorkspace.layersPanel.floatX}
                floatY={pcWorkspace.layersPanel.floatY}
                width={pcWorkspace.layersPanel.width}
                minWidth={220}
                maxWidth={420}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcLayersPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcLayersPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcLayersPanel({ width })}
                testId="pc-layers-panel"
              >
                <LayerPanelContent
                  sidebarFullHeight
                  reorderScopeId="pc-left-layers"
                  palette={editor.palette}
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  checkerDark={settings.checkerboardDark}
                  layers={editor.layers}
                  activeLayerId={editor.activeLayerId}
                  selectedLayerIds={editor.selectedLayerIds}
                  onSelectLayer={editor.setActiveLayerId}
                  onToggleLayerSelected={editor.toggleLayerSelected}
                  onClearLayerSelection={editor.clearLayerSelection}
                  onStartMultiLayerMoveOnCanvas={editor.startMultiLayerMove}
                  onDuplicateSelectedLayers={() => {
                    if (!editor.duplicateSelectedLayers()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onMergeSelectedLayers={editor.mergeSelectedLayers}
                  onDeleteSelectedLayers={() => {
                    if (!editor.deleteSelectedLayers()) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onAddLayer={() => {
                    if (!editor.addNewLayer()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onAddLayerGroup={() => {
                    if (!editor.addNewLayerGroup()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onToggleGroupCollapsed={editor.toggleGroupCollapsed}
                  onSetLayerParentGroup={editor.setLayerParentGroup}
                  onMoveLayerByTreeDrop={editor.moveLayerByTreeDrop}
                  onDuplicateLayer={(id) => {
                    if (!editor.duplicateLayer(id)) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onDeleteLayer={(id) => {
                    if (!editor.deleteLayer(id)) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onMergeDown={editor.mergeLayerDown}
                  onUpdateLayer={editor.updateLayerProps}
                  onReorderLayers={editor.reorderLayers}
                  onClearLayer={editor.clearLayerPixels}
                  onCopyLayer={(id) => {
                    if (editor.copyLayerToClipboard(id)) {
                      showToast(t('toastCopied'))
                    }
                  }}
                  onFlipLayer={editor.flipLayer}
                  onStartLayerMoveOnCanvas={editor.startLayerMove}
                  onAddFirstAnimationFrame={
                    editor.timeline.frames.length <= 1
                      ? () => editor.duplicateFrame('independent')
                      : undefined
                  }
                />
              </PcDockablePanel>
            )}

          {/* Center Canvas Viewport */}
          <div className="flex-1 min-w-0 min-h-0 relative">
            <InteractiveViewport
              projectId={editor.project.id}
              width={editor.project.width}
              height={editor.project.height}
              compositedBuffer={editor.compositedBuffer}
              onionPrevBuffer={editor.onionPrevBuffer}
              onionNextBuffer={editor.onionNextBuffer}
              onionOpacity={editor.onionSkin.opacity}
              isPlaying={editor.isPlaying}
              tool={editor.tool}
              toolSettings={editor.toolSettings}
              cursor={editor.cursor}
              stepPhase={editor.stepPhase}
              floatingShape={editor.floatingShape}
              moveSession={editor.moveSession}
              symmetryMode={editor.symmetryMode}
              showSymmetryGuide={settings.showSymmetryGuide}
              tilePreviewGrid={editor.tilePreviewGrid}
              seamlessWrapMode={editor.seamlessWrapMode}
              hasSelection={editor.hasSelection}
              selectionMask={editor.selectionMask}
              worldSelection={editor.worldSelection}
              showGrid={settings.showGrid}
              checkerboardDark={settings.checkerboardDark}
              activeHexColor={editor.activeHexColor}
              isTransparentColor={editor.isTransparentColorSelected}
              eyedropperDoubleTap={settings.eyedropperDoubleTap}
              eyedropperRightClick={settings.eyedropperRightClick}
              cursorSpeed={settings.cursorSpeed}
              cursorSize={settings.cursorSize}
              previewFlipX={previewFlipX}
              previewFlipY={previewFlipY}
              grayscalePreview={Boolean(settings.grayscalePreview)}
              onResetPreviewFlip={() => {
                setPreviewFlipX(false)
                setPreviewFlipY(false)
              }}
              onResetGrayscalePreview={() => {
                void updateSettings({ grayscalePreview: false })
              }}
              fitTrigger={fitTrigger}
              onModalityChange={setInputModality}
              onMoveCursor={editor.moveCursorTo}
              onBeginDrawAt={(pt, allowOutOfBounds) => {
                if (optionsOpen) setOptionsOpen(false)
                editor.beginDrawAction(pt, allowOutOfBounds)
              }}
              onEndDraw={editor.endDrawAction}
              onAbortStroke={editor.abortStrokePreview}
              onDoubleTapEyedropper={() => {
                editor.pickColorAtCurrentCursor()
              }}
              onRightClickEyedropper={(pt) => editor.pickColorAtCanvasPoint(pt, { restorePreviousTool: true })}
              onMoveFloatingShape={editor.moveFloatingShape}
              onUpdateMoveOffset={editor.updateActiveMoveOffset}
              onResizeSelectionByCorner={editor.resizeActiveSelectionByCorner}
            />
          </div>

          {/* Right Docked PC Panels (Default for Layers on PC!) */}
          {isDesktopViewport &&
            pcWorkspace.previewPanel.mode === 'dock-right' && (
              <PcDockablePanel
                panelId="preview"
                title={t('pcPreviewPanelTitle')}
                icon="eye"
                mode={pcWorkspace.previewPanel.mode}
                floatX={pcWorkspace.previewPanel.floatX}
                floatY={pcWorkspace.previewPanel.floatY}
                width={pcWorkspace.previewPanel.width}
                minWidth={180}
                maxWidth={380}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcPreviewPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcPreviewPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcPreviewPanel({ width })}
                testId="pc-preview-panel"
              >
                <PcLivePreviewContent
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  compositedBuffer={editor.compositedBuffer}
                  checkerDark={settings.checkerboardDark}
                  previewFlipX={previewFlipX}
                  previewFlipY={previewFlipY}
                  grayscalePreview={Boolean(settings.grayscalePreview)}
                  scale={pcWorkspace.previewPanel.scale}
                  onChangeScale={(scale: PcPreviewScale) =>
                    updatePcPreviewPanel({ scale })
                  }
                  isPlaying={editor.isPlaying}
                  frameCount={editor.timeline.frames.length}
                  activeFrameNumber={Math.max(
                    1,
                    editor.timeline.frames.findIndex(
                      (f) => f.id === editor.timeline.activeFrameId
                    ) + 1
                  )}
                  onTogglePlay={editor.togglePlay}
                />
              </PcDockablePanel>
            )}

          {isPcLayersPanelVisible &&
            pcWorkspace.layersPanel.mode === 'dock-right' && (
              <PcDockablePanel
                panelId="layers"
                title={`${t('layersTitle')} (${editor.layers.length})`}
                icon="layers"
                mode={pcWorkspace.layersPanel.mode}
                floatX={pcWorkspace.layersPanel.floatX}
                floatY={pcWorkspace.layersPanel.floatY}
                width={pcWorkspace.layersPanel.width}
                minWidth={220}
                maxWidth={420}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcLayersPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcLayersPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcLayersPanel({ width })}
                testId="pc-layers-panel"
              >
                <LayerPanelContent
                  sidebarFullHeight
                  reorderScopeId="pc-right-layers"
                  palette={editor.palette}
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  checkerDark={settings.checkerboardDark}
                  layers={editor.layers}
                  activeLayerId={editor.activeLayerId}
                  selectedLayerIds={editor.selectedLayerIds}
                  onSelectLayer={editor.setActiveLayerId}
                  onToggleLayerSelected={editor.toggleLayerSelected}
                  onClearLayerSelection={editor.clearLayerSelection}
                  onStartMultiLayerMoveOnCanvas={editor.startMultiLayerMove}
                  onDuplicateSelectedLayers={() => {
                    if (!editor.duplicateSelectedLayers()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onMergeSelectedLayers={editor.mergeSelectedLayers}
                  onDeleteSelectedLayers={() => {
                    if (!editor.deleteSelectedLayers()) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onAddLayer={() => {
                    if (!editor.addNewLayer()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onAddLayerGroup={() => {
                    if (!editor.addNewLayerGroup()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onToggleGroupCollapsed={editor.toggleGroupCollapsed}
                  onSetLayerParentGroup={editor.setLayerParentGroup}
                  onMoveLayerByTreeDrop={editor.moveLayerByTreeDrop}
                  onDuplicateLayer={(id) => {
                    if (!editor.duplicateLayer(id)) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onDeleteLayer={(id) => {
                    if (!editor.deleteLayer(id)) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onMergeDown={editor.mergeLayerDown}
                  onUpdateLayer={editor.updateLayerProps}
                  onReorderLayers={editor.reorderLayers}
                  onClearLayer={editor.clearLayerPixels}
                  onCopyLayer={(id) => {
                    if (editor.copyLayerToClipboard(id)) {
                      showToast(t('toastCopied'))
                    }
                  }}
                  onFlipLayer={editor.flipLayer}
                  onStartLayerMoveOnCanvas={editor.startLayerMove}
                  onAddFirstAnimationFrame={
                    editor.timeline.frames.length <= 1
                      ? () => editor.duplicateFrame('independent')
                      : undefined
                  }
                />
              </PcDockablePanel>
            )}

          {/* Freely Draggable Floating PC Panels (Overlaying workspaceMainRef) */}
          {isDesktopViewport &&
            pcWorkspace.previewPanel.mode === 'floating' && (
              <PcDockablePanel
                panelId="preview"
                title={t('pcPreviewPanelTitle')}
                icon="eye"
                mode={pcWorkspace.previewPanel.mode}
                floatX={pcWorkspace.previewPanel.floatX}
                floatY={pcWorkspace.previewPanel.floatY}
                width={pcWorkspace.previewPanel.width}
                minWidth={180}
                maxWidth={380}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcPreviewPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcPreviewPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcPreviewPanel({ width })}
                testId="pc-preview-panel"
              >
                <PcLivePreviewContent
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  compositedBuffer={editor.compositedBuffer}
                  checkerDark={settings.checkerboardDark}
                  previewFlipX={previewFlipX}
                  previewFlipY={previewFlipY}
                  grayscalePreview={Boolean(settings.grayscalePreview)}
                  scale={pcWorkspace.previewPanel.scale}
                  onChangeScale={(scale: PcPreviewScale) =>
                    updatePcPreviewPanel({ scale })
                  }
                  isPlaying={editor.isPlaying}
                  frameCount={editor.timeline.frames.length}
                  activeFrameNumber={Math.max(
                    1,
                    editor.timeline.frames.findIndex(
                      (f) => f.id === editor.timeline.activeFrameId
                    ) + 1
                  )}
                  onTogglePlay={editor.togglePlay}
                />
              </PcDockablePanel>
            )}

          {isPcLayersPanelVisible &&
            pcWorkspace.layersPanel.mode === 'floating' && (
              <PcDockablePanel
                panelId="layers"
                title={`${t('layersTitle')} (${editor.layers.length})`}
                icon="layers"
                mode={pcWorkspace.layersPanel.mode}
                floatX={pcWorkspace.layersPanel.floatX}
                floatY={pcWorkspace.layersPanel.floatY}
                width={pcWorkspace.layersPanel.width}
                minWidth={220}
                maxWidth={420}
                containerRef={workspaceMainRef}
                onChangeMode={(mode) => updatePcLayersPanel({ mode })}
                onChangeFloatPos={(floatX, floatY) =>
                  updatePcLayersPanel({ floatX, floatY })
                }
                onChangeWidth={(width) => updatePcLayersPanel({ width })}
                testId="pc-layers-panel"
              >
                <LayerPanelContent
                  sidebarFullHeight
                  reorderScopeId="pc-floating-layers"
                  palette={editor.palette}
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  checkerDark={settings.checkerboardDark}
                  layers={editor.layers}
                  activeLayerId={editor.activeLayerId}
                  selectedLayerIds={editor.selectedLayerIds}
                  onSelectLayer={editor.setActiveLayerId}
                  onToggleLayerSelected={editor.toggleLayerSelected}
                  onClearLayerSelection={editor.clearLayerSelection}
                  onStartMultiLayerMoveOnCanvas={editor.startMultiLayerMove}
                  onDuplicateSelectedLayers={() => {
                    if (!editor.duplicateSelectedLayers()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onMergeSelectedLayers={editor.mergeSelectedLayers}
                  onDeleteSelectedLayers={() => {
                    if (!editor.deleteSelectedLayers()) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onAddLayer={() => {
                    if (!editor.addNewLayer()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onAddLayerGroup={() => {
                    if (!editor.addNewLayerGroup()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onToggleGroupCollapsed={editor.toggleGroupCollapsed}
                  onSetLayerParentGroup={editor.setLayerParentGroup}
                  onMoveLayerByTreeDrop={editor.moveLayerByTreeDrop}
                  onDuplicateLayer={(id) => {
                    if (!editor.duplicateLayer(id)) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onDeleteLayer={(id) => {
                    if (!editor.deleteLayer(id)) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onMergeDown={editor.mergeLayerDown}
                  onUpdateLayer={editor.updateLayerProps}
                  onReorderLayers={editor.reorderLayers}
                  onClearLayer={editor.clearLayerPixels}
                  onCopyLayer={(id) => {
                    if (editor.copyLayerToClipboard(id)) {
                      showToast(t('toastCopied'))
                    }
                  }}
                  onFlipLayer={editor.flipLayer}
                  onStartLayerMoveOnCanvas={editor.startLayerMove}
                  onAddFirstAnimationFrame={
                    editor.timeline.frames.length <= 1
                      ? () => editor.duplicateFrame('independent')
                      : undefined
                  }
                />
              </PcDockablePanel>
            )}
        </main>

        {/* Lower Dock */}
        <section className="relative flex flex-col shrink-0 z-20">
          {editor.moveSession ? (
            <motion.div
              key="active-move-bar"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.18,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <ActiveMoveBar
                moveSession={editor.moveSession}
                onMoveStep={editor.updateActiveMoveOffset}
                onChangeSelectionScale={editor.updateActiveSelectionScale}
                onFlipSelectionTransform={editor.flipActiveSelectionTransform}
                onRotateSelectionTransform={editor.rotateActiveSelectionTransform}
                onToggleHandleResize={editor.toggleActiveSelectionHandleResize}
                onToggleAspectLock={editor.toggleActiveSelectionAspectLock}
                onInvertSelectionToTransform={
                  editor.moveSession.confirmExplicitly ? undefined : editor.invertSelectionAndStartTransform
                }
                onCommit={editor.commitActiveMove}
                onCancel={editor.cancelActiveMove}
              />
            </motion.div>
          ) : editor.floatingShape ? (
            <motion.div
              key="floating-transform-bar"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.18,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <FloatingTransformBar
                floatingShape={editor.floatingShape}
                onRotate={editor.rotateFloatingShape}
                onMove={editor.moveFloatingShape}
                onCommit={editor.commitFloatingShape}
                onDiscard={editor.discardFloatingShape}
              />
            </motion.div>
          ) : editor.hasSelection && !optionsOpen ? (
            <motion.div
              key="selection-ready-bar"
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reducedMotion ? 0 : 0.18,
                ease: [0.22, 1, 0.36, 1],
              }}
            >
              <SelectionReadyBar
                onStartMove={() => {
                  editor.startSelectionMove()
                }}
                onClearSelection={editor.clearCurrentSelection}
              />
            </motion.div>
          ) : null}

          {!editor.moveSession && !editor.floatingShape && (
            <ToolDetailPopover
              open={optionsOpen}
              onClose={() => setOptionsOpen(false)}
              tool={editor.tool}
              settings={editor.toolSettings}
              paletteColors={editor.palette.colors}
              useRightClickEyedropper={inputModality === 'mouse'}
              eyedropperRightClick={settings.eyedropperRightClick}
              onToggleEyedropperRightClick={(next) => void updateSettings({ eyedropperRightClick: next })}
              eyedropperDoubleTap={settings.eyedropperDoubleTap}
              onToggleEyedropperDoubleTap={(next) =>
                void updateSettings({ eyedropperDoubleTap: next })
              }
              hasSelection={editor.hasSelection}
              hasSelectedDrawnPixels={editor.hasSelectedDrawnPixels}
              hasClipboard={editor.clipboard !== null}
              previewScalePct={editor.popoverPreviewScalePct}
              onPreviewScaleChange={editor.setPopoverPreviewScalePct}
              onChange={editor.updateToolSettings}
              onStartSelectionMove={() => {
                setOptionsOpen(false)
                editor.startSelectionMove()
              }}
              onNudgeSelection={editor.nudgeSelection}
              onApplyOutline={editor.outlineSelection}
              onCut={() => {
                if (editor.cutSelectedPixels()) showToast(t('toastCut'))
              }}
              onCopy={() => {
                if (editor.copySelectedPixels()) showToast(t('toastCopied'))
              }}
              onPaste={() => {
                if (editor.pasteClipboardPixels()) setOptionsOpen(false)
              }}
              onFlipSelection={(direction) => {
                editor.flipSelectedPixels(direction)
                setOptionsOpen(false)
              }}
              onScaleSelection={(factor) => {
                if (editor.scaleSelectedPixels(factor)) {
                  showToast(t('toastScaledSelection'))
                }
              }}
              onInvertSelection={editor.invertCurrentSelection}
              onInvertSelectionToTransform={
                editor.invertSelectionAndStartTransform
              }
              onClearSelection={editor.clearCurrentSelection}
            />
          )}

          {/* Section 2: Clean Workspace Mode Switcher — ONLY `ツール` / (`レイヤー` | `タイムライン`) + Animation Frame Prev/Play/Next */}
          <div
            className="flex items-center justify-between gap-1.5 px-2.5 py-1 bg-[var(--bg-surface)] border-t-2 border-[var(--border-pixel)] shrink-0"
            data-testid="workspace-mode-bar"
          >
            <div className="grid grid-cols-2 gap-1.5 flex-1 max-w-xs">
              <button
                type="button"
                onClick={() => setWorkspaceTab('tools')}
                className={`relative min-h-[32px] px-2.5 text-xs font-bold flex items-center justify-center gap-1 overflow-hidden ${
                  activeWorkspaceTab === 'tools'
                    ? 'text-[var(--accent-primary-fg)] border-2 border-[var(--border-strong)] cursor-pointer'
                    : 'pixel-btn'
                }`}
                data-testid="workspace-tab-tools"
              >
                {activeWorkspaceTab === 'tools' && (
                  <motion.span
                    layoutId="workspace-active-tab-pill"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 520, damping: 38 }
                    }
                    className="absolute inset-0 bg-[var(--accent-primary)] z-0"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1">
                  <PixelIcon name="pen" size={13} />
                  <span>{t('tabTools')}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOptionsOpen(false)
                  setWorkspaceTab('frames')
                }}
                className={`relative min-h-[32px] px-2.5 text-xs font-bold flex items-center justify-center gap-1 overflow-hidden ${
                  activeWorkspaceTab === 'frames'
                    ? 'text-[var(--accent-primary-fg)] border-2 border-[var(--border-strong)] cursor-pointer'
                    : 'pixel-btn'
                }`}
                data-testid={
                  editor.timeline.frames.length >= 2
                    ? 'workspace-tab-timeline'
                    : 'workspace-tab-layers'
                }
              >
                {activeWorkspaceTab === 'frames' && (
                  <motion.span
                    layoutId="workspace-active-tab-pill"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 520, damping: 38 }
                    }
                    className="absolute inset-0 bg-[var(--accent-primary)] z-0"
                    aria-hidden="true"
                  />
                )}
                <span className="relative z-10 flex items-center gap-1">
                  <PixelIcon
                    name={editor.timeline.frames.length >= 2 ? 'film' : 'layers'}
                    size={13}
                  />
                  <span>
                    {editor.timeline.frames.length >= 2
                      ? `${t('tabTimeline')} (${editor.timeline.frames.length})`
                      : `${t('tabLayers')} (${editor.layers.length})`}
                  </span>
                </span>
              </button>
            </div>

            {editor.timeline.frames.length >= 2 && (
              <div
                className="flex items-center gap-1 shrink-0 ml-auto"
                data-testid="tabbar-frame-controls"
              >
                <button
                  type="button"
                  onClick={() => editor.stepFrame(-1)}
                  className="pixel-btn min-w-[30px] min-h-[30px] flex items-center justify-center"
                  title={t('prevFrameBtn')}
                  data-testid="quick-prev-frame-btn"
                >
                  <PixelIcon name="arrowLeft" size={12} />
                </button>
                <button
                  type="button"
                    onClick={editor.togglePlay}
                    aria-pressed={editor.isPlaying}
                    className={`min-h-[30px] px-2 text-[11px] font-bold flex items-center gap-1 ${
                      editor.isPlaying
                        ? 'pixel-btn pixel-btn-teal'
                        : 'pixel-btn'
                    }`}
                    data-testid="quick-play-toggle-btn"
                  >
                    <PixelIcon
                      name={editor.isPlaying ? 'pause' : 'play'}
                      size={11}
                    />
                    <span>
                      {Math.max(
                        1,
                        editor.timeline.frames.findIndex(
                          (f) => f.id === editor.timeline.activeFrameId
                        ) + 1
                      )}
                      /{editor.timeline.frames.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => editor.stepFrame(1)}
                    className="pixel-btn min-w-[30px] min-h-[30px] flex items-center justify-center"
                    title={t('nextFrameBtn')}
                    data-testid="quick-next-frame-btn"
                  >
                    <PixelIcon name="arrowRight" size={12} />
                </button>
              </div>
            )}
          </div>

          {/* 2. Workspace Content (`ツール` Multi-Row Grid OR `レイヤー` [1 frame] / `タイムライン` [>=2 frames]) */}
          <motion.div
            key={
              activeWorkspaceTab === 'tools'
                ? 'dock-tools'
                : editor.timeline.frames.length <= 1
                  ? 'dock-layers'
                  : 'dock-timeline'
            }
            initial={reducedMotion ? { opacity: 1 } : { opacity: 0.78, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: reducedMotion ? 0 : 0.2,
              ease: [0.22, 1, 0.36, 1],
            }}
            className="flex flex-col shrink-0"
          >
            {activeWorkspaceTab === 'tools' ? (
              <MultiRowToolGrid
                tool={editor.tool}
                toolSettings={editor.toolSettings}
                optionsOpen={optionsOpen}
                globalSettingsOpen={globalSettingsOpen}
                hasActivePreviewFlip={
                  previewFlipX ||
                  previewFlipY ||
                  Boolean(settings.grayscalePreview) ||
                  editor.symmetryMode !== 'none' ||
                  editor.tilePreviewGrid !== 'off' ||
                  editor.seamlessWrapMode !== 'none'
                }
                canUndo={editor.canUndo}
                canRedo={editor.canRedo}
                hasSelection={editor.hasSelection}
                onTapTool={handleTapTool}
                onUndo={editor.undo}
                onRedo={editor.redo}
                onOpenGlobalSettings={() => {
                  setOptionsOpen(false)
                  setHeaderMenuOpen(false)
                  setGlobalSettingsOpen((prev) => !prev)
                }}
              />
            ) : editor.timeline.frames.length <= 1 ? (
              <div
                className="px-2.5 py-2 bg-[var(--bg-surface)] border-t-2 border-[var(--border-pixel)] shrink-0"
                data-testid="inline-layers-workspace"
              >
                <LayerPanelContent
                  compactInline
                  palette={editor.palette}
                  canvasWidth={editor.project.width}
                  canvasHeight={editor.project.height}
                  checkerDark={settings.checkerboardDark}
                  layers={editor.layers}
                  activeLayerId={editor.activeLayerId}
                  selectedLayerIds={editor.selectedLayerIds}
                  onSelectLayer={editor.setActiveLayerId}
                  onToggleLayerSelected={editor.toggleLayerSelected}
                  onClearLayerSelection={editor.clearLayerSelection}
                  onStartMultiLayerMoveOnCanvas={() => {
                    editor.startMultiLayerMove()
                  }}
                  onDuplicateSelectedLayers={() => {
                    if (!editor.duplicateSelectedLayers()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onMergeSelectedLayers={() => {
                    editor.mergeSelectedLayers()
                  }}
                  onDeleteSelectedLayers={() => {
                    if (!editor.deleteSelectedLayers()) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onAddLayer={() => {
                    if (!editor.addNewLayer()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onAddLayerGroup={() => {
                    if (!editor.addNewLayerGroup()) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onToggleGroupCollapsed={editor.toggleGroupCollapsed}
                  onSetLayerParentGroup={editor.setLayerParentGroup}
                  onMoveLayerByTreeDrop={editor.moveLayerByTreeDrop}
                  onDuplicateLayer={(id) => {
                    if (!editor.duplicateLayer(id)) {
                      showToast(t('layerMaxReached'), 'warning')
                    }
                  }}
                  onDeleteLayer={(id) => {
                    if (!editor.deleteLayer(id)) {
                      showToast(t('cannotDeleteLastLayer'), 'warning')
                    }
                  }}
                  onMergeDown={editor.mergeLayerDown}
                  onUpdateLayer={editor.updateLayerProps}
                  onReorderLayers={editor.reorderLayers}
                  onClearLayer={editor.clearLayerPixels}
                  onCopyLayer={(id) => {
                    if (editor.copyLayerToClipboard(id)) {
                      showToast(t('toastCopied'))
                    }
                  }}
                  onFlipLayer={editor.flipLayer}
                  onStartLayerMoveOnCanvas={(id) => {
                    editor.startLayerMove(id)
                  }}
                  onAddFirstAnimationFrame={() => {
                    editor.duplicateFrame('independent')
                  }}
                />
              </div>
            ) : (
              <TimelinePanel
                palette={editor.palette}
                canvasWidth={editor.project.width}
                canvasHeight={editor.project.height}
                checkerDark={settings.checkerboardDark}
                layers={editor.layers}
                activeLayerId={editor.activeLayerId}
                timeline={editor.timeline}
                selectedCellKeys={editor.selectedCellKeys}
                celClipboard={editor.celClipboard}
                isPlaying={editor.isPlaying}
                playbackSpeed={editor.playbackSpeed}
                onionSkin={editor.onionSkin}
                onSelectLayer={editor.setActiveLayerId}
                onUpdateLayer={editor.updateLayerProps}
                onAddLayer={() => {
                  if (!editor.addNewLayer()) {
                    showToast(t('layerMaxReached'), 'warning')
                  }
                }}
                onOpenLayerSheet={() => setLayersOpen(true)}
                onSelectFrame={editor.selectFrame}
                onReorderFrames={editor.reorderFrames}
                onAddEmptyFrame={() => {
                  editor.addEmptyFrame()
                }}
                onDuplicateFrame={(mode) => {
                  editor.duplicateFrame(mode)
                }}
                onDeleteFrame={(fid) => {
                  if (!editor.deleteFrame(fid)) {
                    showToast(t('cannotDeleteLastFrame'), 'warning')
                  }
                }}
                onSetFrameDuration={editor.setFrameDuration}
                onSetDefaultFrameDuration={editor.setDefaultFrameDuration}
                onApplyBatchDuration={editor.applyBatchDuration}
                onClearCell={editor.clearCell}
                onUnlinkCell={editor.unlinkCell}
                onLinkCellToAny={editor.linkCellToAny}
                onToggleCellSelected={editor.toggleCellSelected}
                onClearCellSelection={editor.clearCellSelection}
                onBatchClearCells={editor.batchClearSelectedCells}
                onBatchUnlinkCells={editor.batchUnlinkSelectedCells}
                onBatchLinkCells={editor.batchLinkSelectedCells}
                onCopyActiveCell={() => {
                  if (editor.copyActiveCell()) {
                    showToast(t('toastCopied'))
                  }
                }}
                onPasteToActiveCell={(asLinked) => {
                  if (editor.pasteToActiveCell(asLinked)) {
                    showToast(t('toastPasted'))
                  }
                }}
                onSetPlaybackSpeed={editor.setPlaybackSpeed}
                onSetPlaybackDirection={editor.setPlaybackDirection}
                onSetLoopPlayback={editor.setLoopPlayback}
                onUpdateOnionSkin={editor.updateOnionSkin}
                onToggleGroupCollapsed={editor.toggleGroupCollapsed}
                onSetShowAnimationTags={editor.setShowAnimationTags}
                onSetActiveTagId={editor.setActiveTagId}
                onAddAnimationTag={(tag) => {
                  editor.addAnimationTag(tag)
                }}
                onUpdateAnimationTag={editor.updateAnimationTag}
                onDeleteAnimationTag={editor.deleteAnimationTag}
              />
            )}
          </motion.div>

          {/* 3. Palette Swatch Strip (with fixed leftmost Transparent Slot & Drag Reorder) */}
          <PaletteBar
            colors={editor.palette.colors}
            selectedIndex={editor.selectedColorIndex}
            checkerDark={settings.checkerboardDark}
            onSelectColor={editor.setSelectedColorIndex}
            onReorderColors={(nextColors, nextSelectedIdx) => {
              editor.updateProjectPalette(
                { ...editor.palette, colors: nextColors },
                nextSelectedIdx
              )
            }}
            onOpenPaletteSheet={() => {
              setOptionsOpen(false)
              editor.beginPaletteEditSession()
              setPaletteOpen(true)
            }}
          />

          {/* 4. Bottom Push / Draw Button (Thumb-first on Smartphone/Touch; hidden on PC Mouse!) */}
          {inputModality !== 'mouse' && (
            <DrawButton
              tool={editor.tool}
              toolSettings={editor.toolSettings}
              stepPhase={editor.stepPhase}
              floatingShape={editor.floatingShape}
              moveSession={editor.moveSession}
              isContinuousDrawing={editor.isContinuousDrawing}
              activeHexColor={editor.activeHexColor}
              isTransparentColor={editor.isTransparentColorSelected}
              checkerDark={settings.checkerboardDark}
              tutorialHighlight={tutorialStep === 'editor-draw'}
              onBeginDraw={() => editor.beginDrawAction()}
              onEndDraw={editor.endDrawAction}
              onAbortDraw={editor.abortStrokePreview}
              onCancelStep={editor.cancelMultiStep}
              onCommitShape={editor.commitFloatingShape}
              onCommitMove={editor.commitActiveMove}
            />
          )}
        </section>

        {/* Modals & Sheets */}
        <PaletteSheet
          open={paletteOpen}
          onClose={() => {
            editor.commitPaletteEditSession()
            setPaletteOpen(false)
          }}
          palette={editor.palette}
          selectedIndex={editor.selectedColorIndex}
          checkerDark={settings.checkerboardDark}
          libraryPalettes={palettes}
          onSelectColor={editor.setSelectedColorIndex}
          onUpdatePalette={editor.updateProjectPalette}
          onSaveToLibrary={async (name, colors, meta) => {
            await addLibraryPalette(name, colors, meta)
            showToast(t('toastSavedPalette'), 'success')
          }}
          canvasWidth={editor.project.width}
          canvasHeight={editor.project.height}
          layers={editor.layers}
          activeLayerId={editor.activeLayerId}
          onReplaceColor={editor.replaceProjectColor}
          onCountColorSlotUsage={editor.countPaletteSlotUsage}
          onDeleteColorSlot={editor.deletePaletteColorSlot}
          onRemoveUnusedColors={editor.removeUnusedPaletteColors}
        />

        <LayerSheet
          open={layersOpen}
          onClose={() => setLayersOpen(false)}
          palette={editor.palette}
          canvasWidth={editor.project.width}
          canvasHeight={editor.project.height}
          checkerDark={settings.checkerboardDark}
          layers={editor.layers}
          activeLayerId={editor.activeLayerId}
          selectedLayerIds={editor.selectedLayerIds}
          onSelectLayer={editor.setActiveLayerId}
          onToggleLayerSelected={editor.toggleLayerSelected}
          onClearLayerSelection={editor.clearLayerSelection}
          onStartMultiLayerMoveOnCanvas={() => {
            editor.startMultiLayerMove()
          }}
          onDuplicateSelectedLayers={() => {
            if (!editor.duplicateSelectedLayers()) {
              showToast(t('layerMaxReached'), 'warning')
            }
          }}
          onMergeSelectedLayers={() => {
            editor.mergeSelectedLayers()
          }}
          onDeleteSelectedLayers={() => {
            if (!editor.deleteSelectedLayers()) {
              showToast(t('cannotDeleteLastLayer'), 'warning')
            }
          }}
          onAddLayer={() => {
            if (!editor.addNewLayer()) {
              showToast(t('layerMaxReached'), 'warning')
            }
          }}
          onAddLayerGroup={() => {
            if (!editor.addNewLayerGroup()) {
              showToast(t('layerMaxReached'), 'warning')
            }
          }}
          onToggleGroupCollapsed={editor.toggleGroupCollapsed}
          onSetLayerParentGroup={editor.setLayerParentGroup}
          onMoveLayerByTreeDrop={editor.moveLayerByTreeDrop}
          onDuplicateLayer={(id) => {
            if (!editor.duplicateLayer(id)) {
              showToast(t('layerMaxReached'), 'warning')
            }
          }}
          onDeleteLayer={(id) => {
            if (!editor.deleteLayer(id)) {
              showToast(t('cannotDeleteLastLayer'), 'warning')
            }
          }}
          onMergeDown={editor.mergeLayerDown}
          onUpdateLayer={editor.updateLayerProps}
          onReorderLayers={editor.reorderLayers}
          onClearLayer={editor.clearLayerPixels}
          onCopyLayer={(id) => {
            if (editor.copyLayerToClipboard(id)) {
              showToast(t('toastCopied'))
            }
          }}
          onFlipLayer={editor.flipLayer}
          onStartLayerMoveOnCanvas={(id) => {
            editor.startLayerMove(id)
          }}
        />

        <CanvasResizeModal
          open={resizeOpen}
          currentWidth={editor.project.width}
          currentHeight={editor.project.height}
          layers={editor.layers}
          onClose={() => setResizeOpen(false)}
          onResize={editor.resizeCanvas}
        />

        <UnifiedExportModal
          open={exportOpen}
          mode={exportMode}
          projectId={editor.project.id}
          projectName={editor.project.name}
          width={editor.project.width}
          height={editor.project.height}
          palette={editor.palette}
          layers={editor.layers}
          layerMetas={editor.layers}
          frames={editor.timeline.frames}
          cels={editor.timeline.cels}
          celBuffers={editor.timeline.celBuffers}
          tags={editor.timeline.tags}
          activeTagId={editor.timeline.activeTagId}
          activeFrameIndex={Math.max(
            0,
            editor.timeline.frames.findIndex(
              (f) => f.id === editor.timeline.activeFrameId
            )
          )}
          defaultDirection={editor.timeline.playbackDirection}
          defaultLoop={editor.timeline.loopPlayback}
          checkerDark={settings.checkerboardDark}
          onBeforeProjectExport={editor.flushPendingSave}
          onClose={() => setExportOpen(false)}
          onDownloaded={() => showToast(t('toastExportedFile'), 'success')}
          onShared={() => showToast(t('toastSharedFile'), 'success')}
          onError={(msg) => showToast(msg, 'error')}
        />

        <GlobalEditorSettingsModal
          showTouchEyedropper={inputModality !== 'mouse'}
          open={globalSettingsOpen}
          onClose={() => setGlobalSettingsOpen(false)}
          previewFlipX={previewFlipX}
          previewFlipY={previewFlipY}
          onTogglePreviewFlipX={() => setPreviewFlipX((v) => !v)}
          onTogglePreviewFlipY={() => setPreviewFlipY((v) => !v)}
          onResetPreviewFlip={() => {
            setPreviewFlipX(false)
            setPreviewFlipY(false)
          }}
          symmetryMode={editor.symmetryMode}
          onChangeSymmetryMode={editor.setSymmetryMode}
          tilePreviewGrid={editor.tilePreviewGrid}
          onChangeTilePreviewGrid={editor.setTilePreviewGrid}
          seamlessWrapMode={editor.seamlessWrapMode}
          onChangeSeamlessWrapMode={editor.setSeamlessWrapMode}
          onOpenKeyboardShortcuts={() => {
            setGlobalSettingsOpen(false)
            setShortcutsModalOpen(true)
          }}
          onOpenWebRtcShare={() => {
            setGlobalSettingsOpen(false)
            setWebrtcShareOpen(true)
          }}
        />

        <KeyboardShortcutsModal
          open={shortcutsModalOpen}
          onClose={() => setShortcutsModalOpen(false)}
        />

        <WebRtcShareModal
          open={webrtcShareOpen}
          onClose={() => setWebrtcShareOpen(false)}
          role="sender"
          projectId={editor.project.id}
          projectName={editor.project.name}
          thumbnailPng={editor.project.thumbnailPng}
          onBeforeExport={editor.flushPendingSave}
        />

        <ExportSpriteSheetModal
          open={exportSpriteOpen}
          onClose={() => setExportSpriteOpen(false)}
          projectName={editor.project.name}
          width={editor.project.width}
          height={editor.project.height}
          palette={editor.palette}
          layerMetas={editor.layers}
          frames={editor.timeline.frames}
          cels={editor.timeline.cels}
          celBuffers={editor.timeline.celBuffers}
          fallbackSingleFrameLayers={editor.layers}
          defaultDirection={editor.timeline.playbackDirection}
          checkerDark={settings.checkerboardDark}
          onExportedPng={() => showToast(t('toastExportedSpriteSheet'), 'success')}
          onExportedJson={() => showToast(t('toastExportedSpriteJson'), 'success')}
        />

        <ExportDotdotModal
          open={exportDotdotOpen}
          onClose={() => setExportDotdotOpen(false)}
          projectId={editor.project.id}
          projectName={editor.project.name}
          width={editor.project.width}
          height={editor.project.height}
          palette={editor.palette}
          layers={editor.layers}
          layerMetas={editor.layers}
          frames={editor.timeline.frames}
          cels={editor.timeline.cels}
          celBuffers={editor.timeline.celBuffers}
          tags={editor.timeline.tags}
          showAnimationTags={editor.timeline.showAnimationTags}
          activeTagId={editor.timeline.activeTagId}
          activeLayerId={editor.activeLayerId}
          activeFrameId={editor.timeline.activeFrameId}
          selectedColorIndex={editor.selectedColorIndex}
          defaultDirection={editor.timeline.playbackDirection}
          defaultLoop={editor.timeline.loopPlayback}
          undoCount={editor.undoCount}
          redoCount={editor.redoCount}
          onBeforeExport={editor.flushPendingSave}
          onExported={() => showToast(t('toastExportedDotdot'), 'success')}
          onShared={() => showToast(t('toastSharedFile'), 'success')}
          onError={(msg) => showToast(msg, 'error')}
        />

        {tutorialStep === 'editor-draw' && (
          <TutorialGuideCard
            stepNumber={3}
            totalSteps={4}
            title={t('tutorialStep3Title')}
            description={
              inputModality === 'mouse'
                ? t('tutorialStep3DescMouse')
                : t('tutorialStep3DescTouch')
            }
            primaryLabel={t('tutorialNextBtn')}
            onPrimary={() => setTutorialStep('editor-export')}
            onSkip={() => void skipTutorial()}
            primaryTestId="tutorial-next-btn"
            positionClass="fixed top-14 left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] z-[80]"
            spotlightSelector={
              inputModality === 'mouse'
                ? '[data-testid="editor-workspace-main"]'
                : [
                    '[data-testid="editor-workspace-main"]',
                    '[data-testid="draw-button"]',
                  ]
            }
            spotlightPadding={3}
            spotlightZIndexClass="z-[60]"
          />
        )}

        {tutorialStep === 'editor-export' && (
          <TutorialGuideCard
            stepNumber={4}
            totalSteps={4}
            title={t('tutorialStep4Title')}
            description={t('tutorialStep4Desc')}
            primaryLabel={t('tutorialFinishBtn')}
            onPrimary={() => void completeTutorial()}
            onSkip={() => void skipTutorial()}
            primaryTestId="tutorial-finish-btn"
            positionClass="fixed top-14 left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-[400px] z-[80]"
            spotlightSelector={
              headerMenuOpen
                ? [
                    '[data-testid="editor-menu-popover"]',
                    '[data-testid="editor-export-btn"]',
                  ]
                : '[data-testid="editor-menu-btn"]'
            }
            spotlightPadding={5}
            spotlightZIndexClass="z-[60]"
          />
        )}
      </div>
    </ViewTransition>
  )
}

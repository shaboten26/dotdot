import { useEffect, useState } from 'react'
import type { KeyboardShortcutMap, ShortcutActionId } from '../../types'
import {
  assignKeyboardShortcut,
  DEFAULT_KEYBOARD_SHORTCUTS,
  formatShortcutComboForDisplay,
  keyboardEventToShortcutCombo,
  normalizeKeyboardShortcuts,
  SHORTCUT_DEFINITIONS,
} from '../../utils/keyboardShortcuts'
import { Modal } from '../common/Modal'
import { PixelIcon } from '../common/PixelIcon'
import { useApp } from '../../state/AppContext'
import { useI18n } from '../../i18n/I18nContext'
import type { TranslationKey } from '../../i18n/translations'

const CATEGORY_LABEL_KEYS: Record<
  'tools' | 'edit' | 'view' | 'panels' | 'animation',
  TranslationKey
> = {
  tools: 'shortcutCategoryTools',
  edit: 'shortcutCategoryEdit',
  view: 'shortcutCategoryView',
  panels: 'shortcutCategoryPanels',
  animation: 'shortcutCategoryAnimation',
}

const CATEGORIES: ReadonlyArray<
  'tools' | 'edit' | 'view' | 'panels' | 'animation'
> = ['tools', 'panels', 'view', 'edit', 'animation']

interface KeyboardShortcutsEditorProps {
  compact?: boolean
}

export function KeyboardShortcutsEditor({
  compact = false,
}: KeyboardShortcutsEditorProps) {
  const { settings, updateSettings, showToast } = useApp()
  const { t } = useI18n()

  const shortcuts: KeyboardShortcutMap = normalizeKeyboardShortcuts(
    settings.keyboardShortcuts
  )

  const [recordingAction, setRecordingAction] =
    useState<ShortcutActionId | null>(null)

  useEffect(() => {
    if (!recordingAction) return

    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault()
      e.stopPropagation()

      if (e.key === 'Escape') {
        setRecordingAction(null)
        return
      }

      const combo = keyboardEventToShortcutCombo(e)
      if (!combo) return

      const { next, clearedConflictAction } = assignKeyboardShortcut(
        shortcuts,
        recordingAction,
        combo
      )
      setRecordingAction(null)
      void updateSettings({ keyboardShortcuts: next })

      if (clearedConflictAction) {
        const conflictDef = SHORTCUT_DEFINITIONS.find(
          (d) => d.id === clearedConflictAction
        )
        const conflictLabel = conflictDef
          ? t(conflictDef.labelKey)
          : clearedConflictAction
        showToast(`${t('shortcutConflictReassignedMsg')} (${conflictLabel})`, 'info')
      }
    }

    // Use capture phase so EditorPage's global shortcut listener never triggers while recording!
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [recordingAction, shortcuts, showToast, t, updateSettings])

  const handleClearShortcut = (actionId: ShortcutActionId) => {
    if (recordingAction === actionId) setRecordingAction(null)
    const { next } = assignKeyboardShortcut(shortcuts, actionId, '')
    void updateSettings({ keyboardShortcuts: next })
  }

  const handleResetAll = () => {
    setRecordingAction(null)
    void updateSettings({
      keyboardShortcuts: { ...DEFAULT_KEYBOARD_SHORTCUTS },
    })
    showToast(t('shortcutResetDoneMsg'), 'info')
  }

  return (
    <div
      className={compact ? 'space-y-3' : 'space-y-4'}
      data-testid="keyboard-shortcuts-editor"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed flex-1 min-w-0">
          {t('shortcutEditorHint')}
        </p>

        <button
          type="button"
          onClick={handleResetAll}
          title={t('uiResetDefaults')}
          className="pixel-btn min-h-[34px] px-2.5 text-xs font-bold flex items-center gap-1 shrink-0 max-w-full overflow-hidden"
          data-testid="shortcuts-reset-all-btn"
        >
          <PixelIcon name="undo" size={12} className="shrink-0" />
          <span className="truncate">{t('uiResetDefaults')}</span>
        </button>
      </div>

      {CATEGORIES.map((category) => {
        const items = SHORTCUT_DEFINITIONS.filter(
          (d) => d.category === category
        )
        if (items.length === 0) return null

        return (
          <div
            key={category}
            className="p-2.5 bg-[var(--bg-elevated)] border-2 border-[var(--border-pixel)] space-y-1.5 min-w-0 overflow-hidden"
            data-testid={`shortcut-group-${category}`}
          >
            <div
              className="text-[11px] font-bold text-[var(--accent-teal)] pb-1 border-b border-[var(--border-subtle)] truncate"
              title={t(CATEGORY_LABEL_KEYS[category])}
            >
              {t(CATEGORY_LABEL_KEYS[category])}
            </div>

            <div className="divide-y divide-[var(--border-subtle)] min-w-0">
              {items.map((def) => {
                const isRecording = recordingAction === def.id
                const combo = shortcuts[def.id] ?? ''
                const displayKeyText = isRecording
                  ? t('shortcutPressAnyKeyPrompt')
                  : formatShortcutComboForDisplay(combo)

                return (
                  <div
                    key={def.id}
                    className="py-1.5 flex items-center justify-between gap-2 min-w-0"
                    data-testid={`shortcut-row-${def.id}`}
                  >
                    <span
                      className="text-xs font-bold text-[var(--text-primary)] truncate min-w-0 flex-1"
                      title={t(def.labelKey)}
                    >
                      {t(def.labelKey)}
                    </span>

                    <div className="flex items-center gap-1 shrink-0 max-w-[55%]">
                      <button
                        type="button"
                        onClick={() =>
                          setRecordingAction((prev) =>
                            prev === def.id ? null : def.id
                          )
                        }
                        aria-pressed={isRecording}
                        title={displayKeyText}
                        className={`min-h-[30px] min-w-[76px] sm:min-w-[92px] max-w-[136px] px-2 text-xs font-bold font-mono flex items-center justify-center overflow-hidden ${
                          isRecording
                            ? 'pixel-btn pixel-btn-teal'
                            : combo
                              ? 'pixel-btn'
                              : 'pixel-btn opacity-75'
                        }`}
                        data-testid={`shortcut-bind-btn-${def.id}`}
                      >
                        <span className="truncate min-w-0">{displayKeyText}</span>
                      </button>

                      {combo !== '' && (
                        <button
                          type="button"
                          onClick={() => handleClearShortcut(def.id)}
                          title={t('shortcutUnbindBtn')}
                          aria-label={`${t(def.labelKey)}: ${t('shortcutUnbindBtn')}`}
                          className="pixel-btn min-w-[28px] min-h-[30px] px-1.5 flex items-center justify-center text-[10px]"
                          data-testid={`shortcut-clear-btn-${def.id}`}
                        >
                          <PixelIcon name="close" size={11} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

interface KeyboardShortcutsModalProps {
  open: boolean
  onClose: () => void
}

export function KeyboardShortcutsModal({
  open,
  onClose,
}: KeyboardShortcutsModalProps) {
  const { t } = useI18n()
  return (
    <Modal
      open={open}
      title={t('sectionKeyboardShortcuts')}
      onClose={onClose}
      maxWidthClass="max-w-lg"
    >
      <KeyboardShortcutsEditor compact />
    </Modal>
  )
}

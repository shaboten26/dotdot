import type { KeyboardShortcutMap, ShortcutActionId } from '../types'
import type { TranslationKey } from '../i18n/translations'

export interface ShortcutDefinition {
  id: ShortcutActionId
  labelKey: TranslationKey
  category: 'tools' | 'edit' | 'view' | 'panels' | 'animation'
  defaultCombo: string
}

export const SHORTCUT_DEFINITIONS: ReadonlyArray<ShortcutDefinition> = [
  // Tools
  { id: 'toolPen', labelKey: 'toolPen', category: 'tools', defaultCombo: 'B' },
  { id: 'toolEraser', labelKey: 'toolEraser', category: 'tools', defaultCombo: 'E' },
  { id: 'toolFill', labelKey: 'toolFill', category: 'tools', defaultCombo: 'G' },
  { id: 'toolLine', labelKey: 'toolLine', category: 'tools', defaultCombo: 'L' },
  { id: 'toolShape', labelKey: 'toolShape', category: 'tools', defaultCombo: 'U' },
  { id: 'toolSelect', labelKey: 'toolSelect', category: 'tools', defaultCombo: 'M' },
  {
    id: 'toolEyedropper',
    labelKey: 'toolEyedropper',
    category: 'tools',
    defaultCombo: 'I',
  },

  // Edit / History
  { id: 'undo', labelKey: 'undo', category: 'edit', defaultCombo: 'Ctrl+Z' },
  { id: 'redo', labelKey: 'redo', category: 'edit', defaultCombo: 'Ctrl+Shift+Z' },

  // View / Canvas
  {
    id: 'fitScreen',
    labelKey: 'fitScreen',
    category: 'view',
    defaultCombo: '0',
  },
  {
    id: 'toggleGrid',
    labelKey: 'gridToggle',
    category: 'view',
    defaultCombo: 'Shift+G',
  },
  {
    id: 'toggleGrayscale',
    labelKey: 'grayscalePreviewToggleBtn',
    category: 'view',
    defaultCombo: 'Shift+M',
  },
  {
    id: 'flipPreviewH',
    labelKey: 'flipPreviewHorizontal',
    category: 'view',
    defaultCombo: 'H',
  },
  {
    id: 'flipPreviewV',
    labelKey: 'flipPreviewVertical',
    category: 'view',
    defaultCombo: 'Shift+H',
  },

  // Panels & Palette
  {
    id: 'toggleLayersPanel',
    labelKey: 'pcToggleLayersPanelAction',
    category: 'panels',
    defaultCombo: 'Tab',
  },
  {
    id: 'togglePreviewPanel',
    labelKey: 'pcTogglePreviewPanelAction',
    category: 'panels',
    defaultCombo: 'P',
  },
  {
    id: 'openPalette',
    labelKey: 'toolPalette',
    category: 'panels',
    defaultCombo: 'C',
  },

  // Animation
  {
    id: 'prevFrame',
    labelKey: 'prevFrameBtn',
    category: 'animation',
    defaultCombo: ',',
  },
  {
    id: 'nextFrame',
    labelKey: 'nextFrameBtn',
    category: 'animation',
    defaultCombo: '.',
  },
  {
    id: 'playPause',
    labelKey: 'pcPlayPauseShortcutLabel',
    category: 'animation',
    defaultCombo: 'Alt+P',
  },
  {
    id: 'toggleOnionSkin',
    labelKey: 'onionSkinLabel',
    category: 'animation',
    defaultCombo: 'O',
  },
]

export const ALL_SHORTCUT_ACTION_IDS: ReadonlyArray<ShortcutActionId> =
  SHORTCUT_DEFINITIONS.map((d) => d.id)

export const DEFAULT_KEYBOARD_SHORTCUTS: KeyboardShortcutMap =
  SHORTCUT_DEFINITIONS.reduce((acc, def) => {
    acc[def.id] = def.defaultCombo
    return acc
  }, {} as KeyboardShortcutMap)

const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Shift', 'Alt'])

/**
 * Canonicalize a `KeyboardEvent` or stored key token into a clean combo string:
 * - Primary modifier (`ctrlKey || metaKey`) -> `'Ctrl'`
 * - `'Alt'`, `'Shift'` in deterministic order: `Ctrl+Alt+Shift+<Key>`
 * - Single printable letters are uppercased (`'b'` -> `'B'`).
 * - Shifted punctuation on US/JIS keyboards (`'<'` from `Shift+,` or `'>'` from `Shift+.`)
 *   when `e.code` is `Comma`/`Period` or raw key is `<`/`>` normalizes cleanly.
 * - Returns `null` if only a modifier key was pressed or if the key is reserved (`Escape` / `Enter`).
 */
export function keyboardEventToShortcutCombo(
  e: Pick<
    KeyboardEvent,
    'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >
): string | null {
  const rawKey = e.key
  if (!rawKey || MODIFIER_KEYS.has(rawKey)) return null
  if (rawKey === 'Escape' || rawKey === 'Enter') return null

  let baseKey = rawKey
  let includeShift = Boolean(e.shiftKey)

  if (rawKey === ' ') {
    baseKey = 'Space'
  } else if (e.code === 'Comma' && rawKey === '<') {
    baseKey = ','
  } else if (e.code === 'Period' && rawKey === '>') {
    baseKey = '.'
  } else if (/^Key[A-Z]$/.test(e.code || '')) {
    baseKey = e.code.slice(3).toUpperCase()
  } else if (/^Digit[0-9]$/.test(e.code || '')) {
    baseKey = e.code.slice(5)
  } else if (rawKey.length === 1) {
    const upper = rawKey.toUpperCase()
    const lower = rawKey.toLowerCase()
    if (upper !== lower) {
      baseKey = upper
    } else {
      // Non-alphabetic symbol (e.g. `,`, `.`, `[`, `]`, `/`, `-`, `=`)
      // If no Ctrl/Alt and rawKey is already a shifted symbol (like `<` without `code`), drop redundant Shift
      baseKey = rawKey
      if (!e.ctrlKey && !e.metaKey && !e.altKey && (rawKey === '<' || rawKey === '>')) {
        includeShift = false
      }
    }
  }

  const parts: string[] = []
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (includeShift) parts.push('Shift')
  parts.push(baseKey)

  return parts.join('+')
}

export function normalizeShortcutComboString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (trimmed === '') return ''
  const tokens = trimmed
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
  if (tokens.length === 0) return ''

  let ctrl = false
  let alt = false
  let shift = false
  let keyToken = ''

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    const lower = tok.toLowerCase()
    if (i < tokens.length - 1) {
      if (lower === 'ctrl' || lower === 'cmd' || lower === 'meta' || lower === 'control') {
        ctrl = true
        continue
      }
      if (lower === 'alt' || lower === 'option') {
        alt = true
        continue
      }
      if (lower === 'shift') {
        shift = true
        continue
      }
    }
    keyToken = tok
  }

  if (!keyToken) return null
  const lowerKey = keyToken.toLowerCase()
  if (
    lowerKey === 'escape' ||
    lowerKey === 'esc' ||
    lowerKey === 'enter' ||
    lowerKey === 'control' ||
    lowerKey === 'shift' ||
    lowerKey === 'alt' ||
    lowerKey === 'meta'
  ) {
    return null
  }

  let normalizedBase = keyToken
  if (lowerKey === 'space' || keyToken === ' ') {
    normalizedBase = 'Space'
  } else if (lowerKey === 'tab') {
    normalizedBase = 'Tab'
  } else if (lowerKey === 'backspace') {
    normalizedBase = 'Backspace'
  } else if (lowerKey === 'delete') {
    normalizedBase = 'Delete'
  } else if (lowerKey === 'arrowleft') {
    normalizedBase = 'ArrowLeft'
  } else if (lowerKey === 'arrowright') {
    normalizedBase = 'ArrowRight'
  } else if (lowerKey === 'arrowup') {
    normalizedBase = 'ArrowUp'
  } else if (lowerKey === 'arrowdown') {
    normalizedBase = 'ArrowDown'
  } else if (keyToken.length === 1) {
    normalizedBase = keyToken.toUpperCase()
  }

  const out: string[] = []
  if (ctrl) out.push('Ctrl')
  if (alt) out.push('Alt')
  if (shift) out.push('Shift')
  out.push(normalizedBase)
  return out.join('+')
}

export function normalizeKeyboardShortcuts(
  raw?: Partial<Record<string, unknown>> | null
): KeyboardShortcutMap {
  const result: KeyboardShortcutMap = { ...DEFAULT_KEYBOARD_SHORTCUTS }
  if (!raw || typeof raw !== 'object') return result

  for (const actionId of ALL_SHORTCUT_ACTION_IDS) {
    if (Object.prototype.hasOwnProperty.call(raw, actionId)) {
      const normalized = normalizeShortcutComboString(raw[actionId])
      if (normalized !== null) {
        result[actionId] = normalized
      }
    }
  }
  return result
}

export function formatShortcutComboForDisplay(combo: string): string {
  if (!combo) return '—'
  return combo
    .replace(/\bArrowLeft\b/g, '←')
    .replace(/\bArrowRight\b/g, '→')
    .replace(/\bArrowUp\b/g, '↑')
    .replace(/\bArrowDown\b/g, '↓')
}

/**
 * Assign a shortcut `combo` to `targetAction`, automatically clearing any other action
 * that previously held the exact same non-empty `combo` so shortcuts never silently conflict.
 */
export function assignKeyboardShortcut(
  current: KeyboardShortcutMap,
  targetAction: ShortcutActionId,
  combo: string
): {
  next: KeyboardShortcutMap
  clearedConflictAction: ShortcutActionId | null
} {
  const normalized = normalizeShortcutComboString(combo)
  if (normalized === null) {
    return { next: { ...current }, clearedConflictAction: null }
  }
  const next: KeyboardShortcutMap = { ...current }
  let clearedConflictAction: ShortcutActionId | null = null

  if (normalized !== '') {
    for (const actionId of ALL_SHORTCUT_ACTION_IDS) {
      if (actionId !== targetAction && next[actionId] === normalized) {
        next[actionId] = ''
        clearedConflictAction = actionId
      }
    }
  }

  next[targetAction] = normalized
  return { next, clearedConflictAction }
}

/**
 * Resolve which `ShortcutActionId` matches a `KeyboardEvent` against `shortcuts`.
 * Also preserves standard `Ctrl+Y` fallback for `redo` if `Ctrl+Y` isn't bound to another action.
 */
export function matchShortcutAction(
  e: Pick<
    KeyboardEvent,
    'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'
  >,
  shortcuts: KeyboardShortcutMap
): ShortcutActionId | null {
  const pressed = keyboardEventToShortcutCombo(e)
  if (!pressed) return null

  for (const actionId of ALL_SHORTCUT_ACTION_IDS) {
    if (shortcuts[actionId] && shortcuts[actionId] === pressed) {
      return actionId
    }
  }

  // Secondary ergonomic aliases when unbound
  if (pressed === 'Ctrl+Y') {
    return 'redo'
  }
  if (pressed === 'Alt+ArrowLeft' && shortcuts.prevFrame === ',') {
    return 'prevFrame'
  }
  if (pressed === 'Alt+ArrowRight' && shortcuts.nextFrame === '.') {
    return 'nextFrame'
  }

  return null
}

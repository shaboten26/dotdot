import { useState, type ComponentPropsWithoutRef } from 'react'

type PixelNumberInputProps = Omit<
  ComponentPropsWithoutRef<'input'>,
  'type' | 'value' | 'defaultValue' | 'onChange' | 'inputMode' | 'min' | 'max'
> & {
  min: number
  max: number
  value: number
  onChange: (value: number) => void
}

/** Keep the text the user is typing separate from the committed numeric value. */
export function PixelNumberInput({
  min,
  max,
  value,
  onChange,
  onBlur,
  onKeyDown,
  className,
  ...props
}: PixelNumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <input
      {...props}
      type="text"
      inputMode="numeric"
      className={`pixel-num${className ? ` ${className}` : ''}`}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={(event) => {
        if (draft !== null) {
          const text = draft.normalize('NFKC').trim()
          const parsed = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text) ? Number(text) : NaN
          const next = Number.isFinite(parsed)
            ? Math.min(max, Math.max(min, Math.round(parsed)))
            : min
          if (next !== value) onChange(next)
          setDraft(null)
        }
        onBlur?.(event)
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.defaultPrevented) {
          event.preventDefault()
          event.currentTarget.blur()
        }
      }}
    />
  )
}

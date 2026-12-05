import { useEffect, useRef, type ReactNode } from 'react'

interface Props {
  open: boolean
  onClose: () => void
  /** Position in Fensterkoordinaten (left/top). */
  x: number
  y: number
  align?: 'left' | 'right'
  children: ReactNode
  label: string
}

/**
 * Leichtgewichtiges Popover/Kontextmenü: schließt bei Esc und Klick außerhalb.
 * Liegt mit z-50 über den Webviews.
 */
export function Popover({ open, onClose, x, y, align = 'left', children, label }: Props) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    const onDown = (e: MouseEvent): void => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    // Klicks in eine Webview erreichen das Dokument nicht → bei Fokusverlust schließen
    const onBlur = (): void => onClose()
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('blur', onBlur)
    ref.current?.querySelector<HTMLElement>('button, [tabindex]')?.focus()
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('blur', onBlur)
    }
  }, [open, onClose])

  if (!open) return null
  const style = align === 'right' ? { right: Math.max(8, window.innerWidth - x), top: y } : { left: x, top: y }
  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      style={style}
      className="fixed z-50 min-w-56 rounded-xl bg-surface-2/95 p-1.5 text-sm text-fg shadow-2xl ring-1 ring-white/10 backdrop-blur-xl"
    >
      {children}
    </div>
  )
}

export function MenuItem({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-surface-3 focus-visible:bg-surface-3 focus-visible:outline-none disabled:opacity-40"
    >
      {children}
    </button>
  )
}

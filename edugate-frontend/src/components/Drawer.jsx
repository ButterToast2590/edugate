import { useCallback, useEffect, useRef, useState } from 'react'
import ConfirmDialog from './ConfirmDialog'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

// More than one aria-modal element means another dialog is open on top of the panel
const anotherDialogOpen = () => document.querySelectorAll('[aria-modal="true"]').length > 1

export default function Drawer({
  title,
  children,
  footer,
  dirty = false,
  busy = false,
  wide = false,
  onClose,
}) {
  const panelRef = useRef(null)
  const [confirming, setConfirming] = useState(false)

  const requestClose = useCallback(() => {
    if (busy) return
    if (dirty) setConfirming(true)
    else onClose()
  }, [busy, dirty, onClose])

  // Freeze the page behind the panel, focus the first usable field, and hand focus back on close
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    const opener = document.activeElement
    document.body.style.overflow = 'hidden'

    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      panel
        .querySelector('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')
        ?.focus()
    }
    return () => {
      document.body.style.overflow = previousOverflow
      opener?.focus?.()
    }
  }, [])

  // Esc asks to close, and Tab stays inside the panel
  useEffect(() => {
    function onKey(e) {
      if (anotherDialogOpen()) return
      if (e.key === 'Escape') {
        requestClose()
        return
      }
      if (e.key !== 'Tab') return

      const panel = panelRef.current
      const items = panel ? [...panel.querySelectorAll(FOCUSABLE)] : []
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]

      if (!panel.contains(document.activeElement)) {
        e.preventDefault()
        first.focus()
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const widthClass = wide ? 'max-w-xl sm:w-[36rem]' : 'max-w-md'

  return (
    <div className="fixed inset-0 z-40">
      {/* Clicking the dimmed area does nothing, so typed data is never lost by accident */}
      <div className="absolute inset-0 bg-black/40" aria-hidden="true" />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        className={`drawer-in absolute right-0 top-0 flex h-full w-full flex-col bg-white shadow-2xl ${widthClass}`}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h3 id="drawer-title" className="text-lg font-semibold">{title}</h3>
          <button
            type="button"
            onClick={requestClose}
            disabled={busy}
            aria-label="Close"
            className="-mr-1.5 rounded-lg p-1.5 text-muted hover:bg-surface disabled:opacity-50"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">{children}</div>

        {footer && (
          <div className="flex gap-3 border-t border-line px-6 py-4">
            {typeof footer === 'function' ? footer({ requestClose }) : footer}
          </div>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          title="Discard changes?"
          message="You have unsaved changes. If you close now, they will be lost."
          confirmLabel="Discard"
          danger
          onConfirm={onClose}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  )
}
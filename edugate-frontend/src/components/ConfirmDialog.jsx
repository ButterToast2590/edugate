import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// In-page replacement for window.confirm and window.prompt, which browsers and
// embedded previews can block. Set requireText to make the user type it to confirm.
export default function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  requireText = '',
  onConfirm,
  onCancel,
}) {
  const [typed, setTyped] = useState('')

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onCancel()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const matches = !requireText || typed.trim().toUpperCase() === requireText.toUpperCase()

  function handleSubmit(e) {
    e.preventDefault()
    if (matches) onConfirm()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onCancel}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="dialog-pop w-full max-w-md rounded-[24px] border border-line bg-white p-6 shadow-xl"
      >
        <h3 id="confirm-title" className="text-lg font-semibold">{title}</h3>
        <p className="mt-2 text-sm/relaxed text-muted">{message}</p>

        {requireText && (
          <label className="mt-5 block text-sm text-muted">
            Type{' '}
            <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink">{requireText}</span>{' '}
            to confirm
            <input
              type="text"
              autoFocus
              maxLength={requireText.length}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              className="mt-2 w-full rounded-lg border border-line px-3 py-2 text-ink outline-none focus:border-ios-blue focus:ring-2 focus:ring-ios-blue/30"
            />
          </label>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            autoFocus={!requireText}
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm font-medium hover:bg-surface"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!matches}
            className={
              'rounded-lg px-4 py-2 text-sm font-medium text-white disabled:opacity-40 ' +
              (danger ? 'bg-red-600 hover:bg-red-700' : 'bg-ios-blue hover:bg-ios-blue-dark')
            }
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </div>,
    document.body
  )
}
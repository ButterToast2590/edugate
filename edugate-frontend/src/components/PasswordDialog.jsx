import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

// Shows a temporary password once. Closing it any way except the "I have copied it"
// button asks first, because the password cannot be shown again.
export default function PasswordDialog({ name, email, password, onDone }) {
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [warning, setWarning] = useState(false)

  useEffect(() => {
    // Esc asks before closing, and goes back if the warning is already showing
    const onKey = (e) => e.key === 'Escape' && setWarning((w) => !w)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  async function copy() {
    try {
      await navigator.clipboard.writeText(password)
      setCopied(true)
      setCopyFailed(false)
    } catch {
      setCopyFailed(true)
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={() => setWarning((w) => !w)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="password-title"
        onClick={(e) => e.stopPropagation()}
        className="dialog-pop w-full max-w-md rounded-xl border border-line bg-white p-6 shadow-xl"
      >
        {warning ? (
          <>
            <h3 id="password-title" className="text-lg font-semibold">Close without copying?</h3>
            <p className="mt-2 text-sm/relaxed text-muted">
              This password is shown only once. If you close this without copying it, you will have to
              reset the password to get a new one.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setWarning(false)}
                className="rounded-lg px-4 py-2 text-sm font-medium hover:bg-surface"
              >
                Go back
              </button>
              <button
                type="button"
                onClick={onDone}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Close anyway
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <h3 id="password-title" className="text-lg font-semibold">Temporary password</h3>
              <button
                type="button"
                onClick={() => setWarning(true)}
                aria-label="Close"
                className="-mr-1.5 -mt-1.5 rounded-lg p-1.5 text-muted hover:bg-surface"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <p className="mt-1 text-sm text-muted">
              For {name} ({email})
            </p>

            <code className="mt-4 block select-all break-all rounded-lg border border-line bg-surface px-4 py-3 font-mono text-lg tracking-wide">
              {password}
            </code>

            {copyFailed && (
              <p className="mt-2 text-sm text-red-600">
                Could not copy automatically. Click the password to select it, then press Ctrl+C.
              </p>
            )}

            <p className="mt-4 text-sm/relaxed text-muted">
              This is shown only once. Give it to them privately. An administrator can reset it if needed.
            </p>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={copy}
                className="rounded-lg border border-line px-4 py-2 text-sm font-medium hover:bg-surface"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={() => (copied ? onDone() : setWarning(true))}
                className="rounded-lg bg-ios-blue px-4 py-2 text-sm font-medium text-white hover:bg-ios-blue-dark"
              >
                {copied ? 'I have copied it' : 'Done'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body
  )
}
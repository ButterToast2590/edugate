import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function AppointmentQrBox({ payload, queueNumber = '', onCopy }) {
  const [dataUrl, setDataUrl] = useState('')
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    if (!payload) {
      setDataUrl('')
      return
    }

    const rawText = typeof payload === 'string' ? payload : JSON.stringify(payload)
    QRCode.toDataURL(rawText, {
      width: 200,
      margin: 2,
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) {
          setDataUrl(url)
          setError('')
        }
      })
      .catch(() => {
        if (active) {
          setDataUrl('')
          setError('Could not generate QR')
        }
      })

    return () => {
      active = false
    }
  }, [payload])

  async function handleCopyQueue() {
    if (!queueNumber) return
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(queueNumber)
      }
      setCopied(true)
      onCopy?.(queueNumber)
      setTimeout(() => {
        setCopied(false)
      }, 1600)
    } catch {
      // Ignore clipboard permission errors on restricted contexts
    }
  }

  if (!payload && !queueNumber) return null

  return (
    <div className="relative overflow-hidden rounded-[28px] border border-white/60 bg-gradient-to-br from-sky-200/70 via-indigo-100/60 to-amber-100/70 p-3.5 shadow-[0_14px_40px_rgba(15,23,42,0.08)] sm:p-4">
      {/* Soft ambient light blobs for liquid-glass refraction */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-10 -left-10 h-36 w-36 rounded-full bg-sky-400/35 blur-2xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-10 -right-8 h-36 w-36 rounded-full bg-amber-300/35 blur-2xl"
      />

      <div className="relative flex flex-col items-center gap-4 rounded-[22px] border border-white/75 bg-white/45 p-4 shadow-[inset_0_1px_1px_rgba(255,255,255,0.85)] backdrop-blur-2xl sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="flex flex-col items-center">
          <span className="mb-2 text-[11px] font-medium tracking-wide text-slate-700/80">
            Scan at lane
          </span>

          {!payload ? (
            <div className="flex h-[176px] w-[176px] items-center justify-center rounded-[20px] border border-white/70 bg-white/40 p-3 text-center text-xs text-slate-600 backdrop-blur-md">
              QR ready after booking
            </div>
          ) : error ? (
            <div className="flex h-[176px] w-[176px] items-center justify-center rounded-[20px] border border-white/70 bg-white/50 p-3 text-center text-xs text-rose-700 backdrop-blur-md">
              {error}
            </div>
          ) : !dataUrl ? (
            <div className="h-[176px] w-[176px] animate-pulse rounded-[20px] bg-white/45" />
          ) : (
            <img
              src={dataUrl}
              alt="Freshman Appointment Queue QR Code"
              className="h-[176px] w-[176px] rounded-[20px] border border-white/85 bg-white/90 p-2 shadow-[0_6px_20px_rgba(15,23,42,0.08)]"
            />
          )}
        </div>

        {queueNumber && (
          <div className="w-full flex-1 sm:max-w-xs">
            <div className="rounded-[20px] border border-white/75 bg-white/45 p-4 shadow-[inset_0_1px_1px_rgba(255,255,255,0.8)] backdrop-blur-xl">
              <div className="text-[11px] font-medium text-slate-600">Queue code</div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold tracking-tight text-slate-900 sm:text-base">
                  {queueNumber}
                </span>
                <button
                  type="button"
                  onClick={handleCopyQueue}
                  className="rounded-full border border-white/80 bg-white/65 px-3.5 py-1 text-xs font-medium text-slate-900 shadow-sm backdrop-blur-md transition hover:bg-white/85"
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
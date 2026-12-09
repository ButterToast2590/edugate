import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ToastContext, ToastVisibilityContext } from './toastContext'
import { normalizeToastMessage } from './toastMessages'

const MAX_TOASTS = 3
const DURATION = { success: 4000, error: 7000 }
const EXIT_ANIMATION_DURATION = 200

export default function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const nextId = useRef(1)
  const toastListRef = useRef([])
  const autoDismissTimers = useRef(new Map())
  const exitAnimationTimers = useRef(new Map())

  const updateToasts = useCallback((nextToasts) => {
    toastListRef.current = nextToasts
    setToasts(nextToasts)
  }, [])

  const dismiss = useCallback((toastId) => {
    const toast = toastListRef.current.find((item) => item.id === toastId)
    if (!toast || toast.isExiting) return

    clearTimeout(autoDismissTimers.current.get(toastId))
    autoDismissTimers.current.delete(toastId)
    updateToasts(
      toastListRef.current.map((item) =>
        item.id === toastId ? { ...item, isExiting: true } : item
      )
    )

    const exitTimer = setTimeout(() => {
      updateToasts(toastListRef.current.filter((item) => item.id !== toastId))
      exitAnimationTimers.current.delete(toastId)
    }, EXIT_ANIMATION_DURATION)
    exitAnimationTimers.current.set(toastId, exitTimer)
  }, [updateToasts])

  const push = useCallback(
    (type, text) => {
      const message = normalizeToastMessage(type, text)
      const activeToasts = toastListRef.current.filter((toast) => !toast.isExiting)
      if (activeToasts.length >= MAX_TOASTS) dismiss(activeToasts[0].id)

      const toastId = nextId.current++
      let nextToasts = [
        ...toastListRef.current,
        { id: toastId, type, text: message, isExiting: false },
      ]
      if (nextToasts.length > MAX_TOASTS + 1) {
        const oldestExitingToast = nextToasts.find((toast) => toast.isExiting)
        if (oldestExitingToast) {
          clearTimeout(exitAnimationTimers.current.get(oldestExitingToast.id))
          exitAnimationTimers.current.delete(oldestExitingToast.id)
          nextToasts = nextToasts.filter((toast) => toast.id !== oldestExitingToast.id)
        }
      }
      updateToasts(nextToasts)
      const timer = setTimeout(() => dismiss(toastId), DURATION[type])
      autoDismissTimers.current.set(toastId, timer)
    },
    [dismiss, updateToasts]
  )

  useEffect(() => {
    const autoDismissTimerMap = autoDismissTimers.current
    const exitAnimationTimerMap = exitAnimationTimers.current
    return () => {
      autoDismissTimerMap.forEach((timer) => clearTimeout(timer))
      exitAnimationTimerMap.forEach((timer) => clearTimeout(timer))
      autoDismissTimerMap.clear()
      exitAnimationTimerMap.clear()
    }
  }, [])

  const api = useMemo(
    () => ({
      success: (text) => push('success', text),
      error: (text) => push('error', text),
    }),
    [push]
  )

  return (
    <ToastContext.Provider value={api}>
      <ToastVisibilityContext.Provider value={toasts.length > 0}>
        {children}
        {createPortal(
          <div
            aria-live="polite"
            aria-relevant="additions text"
            className="pointer-events-none fixed inset-x-4 bottom-4 z-[100] flex flex-col gap-3 sm:inset-x-auto sm:bottom-6 sm:left-6 sm:w-96 sm:max-w-[calc(100vw-3rem)]"
          >
            {toasts.map((toast) => (
              <div
                key={toast.id}
                role={toast.type === 'error' ? 'alert' : 'status'}
                className={`pointer-events-auto flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm text-white shadow-xl ${
                  toast.isExiting ? 'toast-slide-out' : 'toast-slide-in'
                } ${
                  toast.type === 'error'
                    ? 'border-red-300 bg-red-700'
                    : 'border-soft-gold/70 bg-navy-primary'
                }`}
              >
                <span className="min-w-0 flex-1 break-words leading-5">{toast.text}</span>
                <button
                  type="button"
                  onClick={() => dismiss(toast.id)}
                  aria-label="Dismiss"
                  className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M6 6l12 12M18 6L6 18" />
                  </svg>
                </button>
              </div>
            ))}
          </div>,
          document.body
        )}
      </ToastVisibilityContext.Provider>
    </ToastContext.Provider>
  )
}
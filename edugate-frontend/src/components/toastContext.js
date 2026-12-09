import { createContext, useContext } from 'react'

export const ToastContext = createContext(null)
export const ToastVisibilityContext = createContext(false)

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>')
  return ctx
}

export function useToastVisibility() {
  return useContext(ToastVisibilityContext)
}
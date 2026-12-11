import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { createPortal } from 'react-dom'
import { auth } from '../firebase'
import ConfirmDialog from './ConfirmDialog'
import { clearPortalViewState } from '../utils/safeSessionState'

export default function SignOutButton({
  className = '',
  disabled = false,
  warning = '',
  onClick,
}) {
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState('')

  async function confirmSignOut() {
    if (signingOut) return
    setSigningOut(true)
    setError('')
    try {
      await signOut(auth)
      clearPortalViewState()
      navigate('/login', { replace: true })
    } catch (signOutError) {
      console.error('Could not sign out:', signOutError)
      setError('Could not sign out. Please try again.')
      setSigningOut(false)
    }
  }

  function cancelSignOut() {
    if (signingOut) return
    setConfirming(false)
    setError('')
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => {
          onClick?.()
          setError('')
          setConfirming(true)
        }}
        disabled={disabled || signingOut}
        className="rounded-full border border-line bg-white px-5 py-2 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50"
      >
        Sign Out
      </button>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {error}
        </p>
      )}
      {confirming && (
        createPortal(
          <ConfirmDialog
            title="Sign out?"
            message={`Are you sure you want to sign out?${warning ? ` ${warning}` : ''}`}
            confirmLabel={signingOut ? 'Signing out...' : 'Confirm'}
            onConfirm={confirmSignOut}
            onCancel={cancelSignOut}
          />,
          document.body
        )
      )}
    </div>
  )
}

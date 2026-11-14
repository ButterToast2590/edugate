import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'

export default function Placeholder({ title }) {
  const navigate = useNavigate()

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  return (
    <div className="p-8">
      <h1 className="text-3xl font-bold text-blue-800">{title}</h1>
      <p className="mt-2 text-gray-600">Coming soon.</p>
      <button
        onClick={handleSignOut}
        className="mt-6 rounded border border-blue-700 px-4 py-2 text-blue-700 hover:bg-blue-100"
      >
        Sign out
      </button>
    </div>
  )
}
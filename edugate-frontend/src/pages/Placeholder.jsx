import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'

export default function Placeholder({ title }) {
  const navigate = useNavigate()
  const [result, setResult] = useState('')

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  async function testApi() {
    try {
      const data = await apiFetch('/api/admin/ping')
      setResult(JSON.stringify(data))
    } catch {
      setResult('Could not reach the server. Is the backend running?')
    }
  }

  return (
    <div className="p-8">
      <h1 className="text-3xl font-bold text-blue-800">{title}</h1>
      <p className="mt-2 text-gray-600">Coming soon.</p>
      <div className="mt-6 flex gap-3">
        <button
          onClick={testApi}
          className="rounded bg-blue-700 px-4 py-2 text-white hover:bg-blue-800"
        >
          Test API
        </button>
        <button
          onClick={handleSignOut}
          className="rounded border border-blue-700 px-4 py-2 text-blue-700 hover:bg-blue-100"
        >
          Sign out
        </button>
      </div>
      {result && <p className="mt-4 font-mono text-sm text-gray-700">{result}</p>}
    </div>
  )
}
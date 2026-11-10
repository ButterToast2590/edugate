import { useState } from 'react'

export default function Login() {
  const [tab, setTab] = useState('student')

  const tabClass = (name) =>
    `flex-1 py-2 font-semibold ${
      tab === name
        ? 'border-b-2 border-blue-700 text-blue-700'
        : 'text-gray-500'
    }`

  return (
    <div className="flex min-h-screen items-center justify-center bg-blue-50 p-6">
      <div className="w-full max-w-sm rounded-xl bg-white p-6 shadow">
        <h1 className="mb-4 text-center text-2xl font-bold text-blue-800">
          Log In
        </h1>
        <div className="mb-4 flex">
          <button onClick={() => setTab('student')} className={tabClass('student')}>
            Student Portal
          </button>
          <button onClick={() => setTab('personnel')} className={tabClass('personnel')}>
            School Personnel
          </button>
        </div>
        <input
          type="email"
          placeholder={tab === 'student' ? 'Student email' : 'Staff email'}
          className="mb-3 w-full rounded border p-2"
        />
        <input
          type="password"
          placeholder="Password"
          className="mb-4 w-full rounded border p-2"
        />
        <button className="w-full rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800">
          Log In
        </button>
      </div>
    </div>
  )
}
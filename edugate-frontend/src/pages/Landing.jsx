import { Link } from 'react-router-dom'

export default function Landing() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-blue-50 p-6 text-center">
      <h1 className="text-5xl font-bold text-blue-800">EduGate</h1>
      <p className="mt-3 max-w-md text-gray-600">
        APSO University online enrollment. No queues, no paperwork.
      </p>
      <div className="mt-8 flex gap-4">
        <Link
          to="/register"
          className="rounded-lg bg-blue-700 px-6 py-3 font-semibold text-white hover:bg-blue-800"
        >
          Register
        </Link>
        <Link
          to="/login"
          className="rounded-lg border border-blue-700 px-6 py-3 font-semibold text-blue-700 hover:bg-blue-100"
        >
          Log In
        </Link>
      </div>
    </div>
  )
}
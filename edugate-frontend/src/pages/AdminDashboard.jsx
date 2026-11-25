import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import AcademicPeriods from '../components/AcademicPeriods'

const empty = {
  courseCode: '',
  title: '',
  units: '',
  pricePerUnit: '',
  program: '',
  yearLevel: '1',
  semester: '1',
  prerequisites: '',
}

export default function AdminDashboard() {
  const navigate = useNavigate()
  const [courses, setCourses] = useState([])
  const [form, setForm] = useState(empty)
  const [message, setMessage] = useState('')

  async function load() {
    const data = await apiFetch('/api/courses')
    if (Array.isArray(data)) setCourses(data)
    else setMessage(data.error || 'Could not load courses')
  }

  useEffect(() => {
    load()
  }, [])

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function handleSubmit(e) {
    e.preventDefault()
    setMessage('')
    const body = {
      courseCode: form.courseCode,
      title: form.title,
      units: Number(form.units),
      pricePerUnit: Number(form.pricePerUnit),
      program: form.program,
      yearLevel: Number(form.yearLevel),
      semester: Number(form.semester),
      prerequisites: form.prerequisites
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    }
    const data = await apiFetch('/api/courses', {
      method: 'POST',
      body: JSON.stringify(body),
    })
    if (data.error) {
      setMessage(data.error)
      return
    }
    setForm(empty)
    setMessage('Course saved.')
    load()
  }

  async function handleDelete(code) {
    if (!window.confirm('Delete ' + code + '?')) return
    const data = await apiFetch('/api/courses/' + code, { method: 'DELETE' })
    setMessage(data.error || 'Course deleted.')
    load()
  }

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  const input = 'rounded border p-2'

  return (
    <div className="mx-auto max-w-5xl p-8">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-blue-800">Administrator Portal</h1>
        <button
          onClick={handleSignOut}
          className="rounded border border-blue-700 px-4 py-2 text-blue-700 hover:bg-blue-100"
        >
          Sign out
        </button>
      </div>
      
      <AcademicPeriods />
      <h2 className="mt-8 text-xl font-semibold">Course catalog</h2>

      <form onSubmit={handleSubmit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <input className={input} placeholder="Course code (e.g. IT101)" value={form.courseCode} onChange={set('courseCode')} required />
        <input className={input} placeholder="Title" value={form.title} onChange={set('title')} required />
        <input className={input} type="number" step="0.5" placeholder="Units" value={form.units} onChange={set('units')} required />
        <input className={input} type="number" placeholder="Price per unit (PHP)" value={form.pricePerUnit} onChange={set('pricePerUnit')} required />
        <input className={input} placeholder="Program (e.g. BSIT)" value={form.program} onChange={set('program')} required />
        <div className="flex gap-3">
          <select className={input + ' flex-1'} value={form.yearLevel} onChange={set('yearLevel')}>
            <option value="1">Year 1</option>
            <option value="2">Year 2</option>
            <option value="3">Year 3</option>
            <option value="4">Year 4</option>
          </select>
          <select className={input + ' flex-1'} value={form.semester} onChange={set('semester')}>
            <option value="1">1st semester</option>
            <option value="2">2nd semester</option>
          </select>
        </div>
        <input className={input + ' sm:col-span-2'} placeholder="Prerequisites, comma separated (e.g. IT101, IT102)" value={form.prerequisites} onChange={set('prerequisites')} />
        <button className="rounded bg-blue-700 py-2 font-semibold text-white hover:bg-blue-800 sm:col-span-2">
          Add course
        </button>
      </form>

      {message && <p className="mt-3 text-sm text-gray-700">{message}</p>}

      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b text-gray-600">
              <th className="py-2">Code</th>
              <th>Title</th>
              <th>Units</th>
              <th>Price/unit</th>
              <th>Curriculum slot</th>
              <th>Prerequisites</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {courses.map((c) => (
              <tr key={c.courseCode} className="border-b">
                <td className="py-2 font-semibold">{c.courseCode}</td>
                <td>{c.title}</td>
                <td>{c.units}</td>
                <td>{c.pricePerUnit}</td>
                <td>{c.program ? c.program + ' Y' + c.yearLevel + ' S' + c.semester : '-'}</td>
                <td>{c.prerequisites.join(', ') || 'None'}</td>
                <td>
                  <button onClick={() => handleDelete(c.courseCode)} className="text-red-600 hover:underline">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
            {courses.length === 0 && (
              <tr>
                <td colSpan="7" className="py-4 text-gray-500">No courses yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
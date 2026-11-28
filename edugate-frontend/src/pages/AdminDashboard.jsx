import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import AcademicPeriods from '../components/AcademicPeriods'
import ProgramsManager from '../components/ProgramsManager'
import SubjectsManager from '../components/SubjectsManager'
import FacultyManagement from '../components/FacultyManagement'
import EnrollmentPersonnel from '../components/EnrollmentPersonnel'

const tabs = [
  { id: 'periods', label: 'Academic periods' },
  { id: 'courses', label: 'Courses' },
  { id: 'subjects', label: 'Subjects' },
  { id: 'faculty', label: 'Faculty' },
  { id: 'personnel', label: 'Enrollment personnel' },
]

export default function AdminDashboard() {
  const navigate = useNavigate()
  const [tab, setTab] = useState('periods')

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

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

      <nav className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={
              'pb-2 font-medium ' +
              (tab === t.id
                ? 'border-b-2 border-blue-700 text-blue-700'
                : 'text-gray-500 hover:text-gray-800')
            }
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'periods' && <AcademicPeriods />}
      {tab === 'courses' && <ProgramsManager />}
      {tab === 'subjects' && <SubjectsManager />}
      {tab === 'faculty' && <FacultyManagement />}
      {tab === 'personnel' && <EnrollmentPersonnel />}
    </div>
  )
}
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import AcademicPeriods from '../components/AcademicPeriods'
import ProgramsManager from '../components/ProgramsManager'
import SubjectsManager from '../components/SubjectsManager'
import CurriculumManager from '../components/CurriculumManager'
import FacultyManagement from '../components/FacultyManagement'
import EnrollmentPersonnel from '../components/EnrollmentPersonnel'
import OfferingsManager from '../components/OfferingsManager'

const tabs = [
  { id: 'periods', label: 'Academic periods' },
  { id: 'courses', label: 'Courses' },
  { id: 'subjects', label: 'Subjects' },
  { id: 'curriculum', label: 'Curriculum' },
  { id: 'faculty', label: 'Faculty' },
  { id: 'personnel', label: 'Enrollment personnel' },
  { id: 'offerings', label: 'Offerings' },
]

export default function AdminDashboard() {
  const navigate = useNavigate()
  const [tab, setTab] = useState('periods')

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
          <h1 className="text-3xl font-bold text-ink">Administrator Portal</h1>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          className="rounded-full border border-line bg-white px-5 py-2 text-sm font-medium text-ink hover:bg-surface"
        >
          Sign out
        </button>
      </div>

      <nav className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={
              'pb-2.5 text-sm font-medium transition-colors ' +
              (tab === t.id
                ? 'border-b-2 border-ios-blue text-ios-blue'
                : 'text-muted hover:text-ink')
            }
          >
            {t.label}
          </button>
        ))}
      </nav>

      {tab === 'periods' && <AcademicPeriods />}
      {tab === 'courses' && <ProgramsManager />}
      {tab === 'subjects' && <SubjectsManager />}
      {tab === 'curriculum' && <CurriculumManager />}
      {tab === 'faculty' && <FacultyManagement />}
      {tab === 'personnel' && <EnrollmentPersonnel />}
      {tab === 'offerings' && <OfferingsManager />}
    </div>
  )
}
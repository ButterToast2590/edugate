import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import ErrorBoundary from '../components/ErrorBoundary'
import { useToast } from '../components/toastContext'
import shared from 'edugate-shared'
import AcademicPeriods from '../components/AcademicPeriods'
import ProgramsManager from '../components/ProgramsManager'
import SubjectsManager from '../components/SubjectsManager'
import CurriculumManager from '../components/CurriculumManager'
import PersonnelManagement from '../components/PersonnelManagement'
import EnrollmentPersonnel from '../components/EnrollmentPersonnel'
import OfferingsManager from '../components/OfferingsManager'
import AdminAuditLog from '../components/AdminAuditLog'
import TuitionFeesManager from '../components/TuitionFeesManager'

const tabs = [
  { id: 'periods', label: 'Academic periods' },
  { id: 'courses', label: 'Courses' },
  { id: 'subjects', label: 'Subjects' },
  { id: 'curriculum', label: 'Curriculum' },
  { id: 'staff-accounts', label: 'Personnel' },
  { id: 'personnel', label: 'Enrollment personnel' },
  { id: 'offerings', label: 'Offerings' },
  { id: 'tuition-fees', label: 'Tuition & Fees' },
  { id: 'audit-log', label: 'Audit Log' },
]

export default function AdminDashboard() {
  const navigate = useNavigate()
  const toast = useToast()
  const [tab, setTab] = useState('periods')
  const [signingOut, setSigningOut] = useState(false)

  async function handleSignOut() {
    if (signingOut) return
    setSigningOut(true)
    try {
      await signOut(auth)
      navigate('/login')
    } catch (error) {
      console.error('Could not sign out of the Admin portal:', error)
      toast.error(shared.MESSAGES.misunderstood)
      setSigningOut(false)
    }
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
          disabled={signingOut}
          className="rounded-full border border-line bg-white px-5 py-2 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50"
        >
          {signingOut ? 'Signing out...' : 'Sign out'}
        </button>
      </div>

      <nav className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            disabled={signingOut}
            className={
              'pb-2.5 text-sm font-medium transition-colors ' +
              (tab === t.id
                ? 'border-b-2 border-ios-blue text-ios-blue'
                : 'text-muted hover:text-ink') +
              (signingOut ? ' opacity-50' : '')
            }
          >
            {t.label}
          </button>
        ))}
      </nav>

      <ErrorBoundary
        key={tab}
        title="This Admin tab could not be displayed."
        recoveryLabel="Try this tab again"
      >
        {tab === 'periods' && <AcademicPeriods />}
        {tab === 'courses' && <ProgramsManager />}
        {tab === 'subjects' && <SubjectsManager />}
        {tab === 'curriculum' && <CurriculumManager />}
        {tab === 'staff-accounts' && <PersonnelManagement />}
        {tab === 'personnel' && <EnrollmentPersonnel />}
        {tab === 'offerings' && <OfferingsManager />}
        {tab === 'tuition-fees' && <TuitionFeesManager />}
        {tab === 'audit-log' && <AdminAuditLog />}
      </ErrorBoundary>
    </div>
  )
}
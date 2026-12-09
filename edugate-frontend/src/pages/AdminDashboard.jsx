import { useState } from 'react'
import ErrorBoundary from '../components/ErrorBoundary'
import SignOutButton from '../components/SignOutButton'
import AcademicPeriods from '../components/AcademicPeriods'
import ProgramsManager from '../components/ProgramsManager'
import SubjectsManager from '../components/SubjectsManager'
import CurriculumManager from '../components/CurriculumManager'
import PersonnelManagement from '../components/PersonnelManagement'
import EnrollmentPersonnel from '../components/EnrollmentPersonnel'
import OfferingsManager from '../components/OfferingsManager'
import AdminAuditLog from '../components/AdminAuditLog'
import TuitionFeesManager from '../components/TuitionFeesManager'
import { readSessionValue, writeSessionValue } from '../utils/safeSessionState'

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
  const [tab, setTab] = useState(() =>
    readSessionValue(
      'edugate_admin_tab_v1',
      'periods',
      (savedTab) => tabs.some((availableTab) => availableTab.id === savedTab)
    )
  )

  function selectTab(nextTab) {
    setTab(nextTab)
    writeSessionValue('edugate_admin_tab_v1', nextTab)
  }

  return (
    <div className="mx-auto max-w-5xl px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
          <h1 className="text-3xl font-bold text-ink">Administrator Portal</h1>
        </div>
        <SignOutButton />
      </div>

      <nav className="mt-6 flex gap-6 overflow-x-auto whitespace-nowrap border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => selectTab(t.id)}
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
import { useState } from 'react'
import ErrorBoundary from '../components/ErrorBoundary'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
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

const navigationGroups = [
  {
    label: 'Academic setup',
    tabs: [
      { id: 'periods', label: 'Academic periods' },
      { id: 'courses', label: 'Courses' },
      { id: 'curriculum', label: 'Curriculum & checklists' },
      { id: 'subjects', label: 'Subject catalog' },
    ],
  },
  {
    label: 'People & access',
    tabs: [
      { id: 'staff-accounts', label: 'Personnel accounts' },
      { id: 'personnel', label: 'Enrollment duty' },
    ],
  },
  {
    label: 'Operations',
    tabs: [
      { id: 'offerings', label: 'Subject offerings' },
      { id: 'tuition-fees', label: 'Tuition & fees' },
      { id: 'audit-log', label: 'Audit log' },
    ],
  },
]
const tabs = navigationGroups.flatMap((group) => group.tabs)

export default function AdminDashboard() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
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
    setMobileNavigationOpen(false)
  }

  return (
    <div className="min-h-screen bg-page-surface lg:grid lg:grid-cols-[17rem_minmax(0,1fr)]">
      <header className="flex items-center justify-between gap-4 border-b border-border-subtle bg-card-surface px-4 py-3 lg:hidden">
        <div className="flex min-w-0 items-center gap-3">
          <APSOUniversityLogo className="h-11 w-11" />
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-[0.14em] text-navy-primary">
              APSO University
            </p>
            <p className="text-xs text-text-secondary">Administrator portal</p>
          </div>
        </div>
        <button
          type="button"
          aria-controls="admin-navigation"
          aria-expanded={mobileNavigationOpen}
          aria-label={mobileNavigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
          onClick={() => setMobileNavigationOpen((isOpen) => !isOpen)}
          className="flex shrink-0 items-center gap-2 rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-sm font-semibold text-navy-primary hover:bg-page-surface"
        >
          <span aria-hidden="true" className="flex flex-col gap-1">
            <span className="h-0.5 w-4 rounded bg-current" />
            <span className="h-0.5 w-4 rounded bg-current" />
            <span className="h-0.5 w-4 rounded bg-current" />
          </span>
          {mobileNavigationOpen ? 'Close menu' : 'Menu'}
        </button>
      </header>

      <aside
        id="admin-navigation"
        className={`${mobileNavigationOpen ? 'block' : 'hidden'} border-b border-border-subtle bg-card-surface lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:border-b-0 lg:border-r`}
      >
        <div className="flex min-h-[70vh] flex-1 flex-col p-5 lg:min-h-0">
          <div className="mb-8 hidden items-center gap-3 lg:flex">
            <APSOUniversityLogo className="h-12 w-12" />
            <div>
              <p className="text-sm font-bold tracking-wide text-navy-primary">APSO University</p>
              <p className="text-xs text-text-secondary">Administrator portal</p>
            </div>
          </div>

          <nav aria-label="Administrator sections" className="space-y-7">
            {navigationGroups.map((group) => (
              <section key={group.label}>
                <h2 className="px-3 text-[11px] font-bold uppercase tracking-[0.16em] text-text-secondary">
                  {group.label}
                </h2>
                <ul className="mt-2 space-y-1">
                  {group.tabs.map((item) => {
                    const isSelected = tab === item.id
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          aria-current={isSelected ? 'page' : undefined}
                          onClick={() => selectTab(item.id)}
                          className={`group relative flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                            isSelected
                              ? 'bg-pale-oat text-navy-primary'
                              : 'text-text-secondary hover:bg-page-surface hover:text-navy-primary'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              isSelected ? 'bg-soft-gold' : 'bg-border-subtle group-hover:bg-soft-gold'
                            }`}
                          />
                          {item.label}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </nav>

          <div className="mt-auto border-t border-border-subtle pt-5">
            <SignOutButton onClick={() => setMobileNavigationOpen(false)} />
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <header className="border-b border-border-subtle bg-card-surface/90 px-5 py-5 sm:px-7 lg:px-10">
          <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-text-secondary">
                APSO University · Administration
              </p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-navy-primary">
                Administrator workspace
              </h1>
            </div>
            <span className="rounded-full border border-border-subtle bg-page-surface px-3.5 py-1.5 text-xs font-semibold text-text-secondary">
              {tabs.find((item) => item.id === tab)?.label || 'Academic periods'}
            </span>
          </div>
        </header>

        <main className="px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
          <div className="mx-auto max-w-[1500px] rounded-[28px] border border-border-subtle bg-card-surface p-4 shadow-sm sm:p-6 lg:p-8">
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
        </main>
      </div>
    </div>
  )
}
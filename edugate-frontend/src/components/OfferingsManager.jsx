import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { findOfferingCurriculumPlacement } from '../lib/offerings'

const { cleanCode, normalizeStatus } = shared
const semesterText = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }

function periodKeyOf(p, idx) {
  if (p.id) return String(p.id)
  if (p.code) return String(p.code)
  const yr = p.academicYear || p.year || 'period'
  const sem = p.semester || p.term || idx + 1
  return `${yr}-${sem}`.replace(/\s+/g, '-')
}

function periodLabelOf(p) {
  if (p.label) return p.label
  const yr = p.academicYear || p.year || ''
  const semRaw = p.semester || p.term || ''
  const semLabel = semesterText[Number(semRaw)] || semRaw
  return [yr, semLabel].filter(Boolean).join(' · ') || p.code || p.id || 'Academic period'
}

const emptyForm = {
  subjectCode: '',
  section: '',
  instructor: '',
  schedule: '',
  room: '',
  maxSlots: '40',
}

export default function OfferingsManager() {
  const toast = useToast()
  const [periods, setPeriods] = useState([])
  const [selectedPeriodKey, setSelectedPeriodKey] = useState('')
  const [subjects, setSubjects] = useState([])
  const [programs, setPrograms] = useState([])
  const [curriculumPlacements, setCurriculumPlacements] = useState([])
  const [selectedCourseCode, setSelectedCourseCode] = useState('ALL')
  const [curriculumCourse, setCurriculumCourse] = useState('')
  const [curriculumItems, setCurriculumItems] = useState([])

  const [offerings, setOfferings] = useState([])
  const [loadingBase, setLoadingBase] = useState(true)
  const [baseReady, setBaseReady] = useState(false)
  const [loadingList, setLoadingList] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)

  const [drawer, setDrawer] = useState(null) 
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [deleteTarget, setDeleteTarget] = useState(null)

  async function loadBase() {
    setLoadingBase(true)
    setBaseReady(false)
    setLoadError('')
    const [perData, subjData, progData, curriculumData] = await Promise.all([
      apiFetch('/api/academic-periods'),
      apiFetch('/api/subjects'),
      apiFetch('/api/programs'),
      apiFetch('/api/curricula'),
    ])

    if (!Array.isArray(subjData)) {
      setLoadError(subjData?.error || 'Could not load subjects for offerings')
      setLoadingBase(false)
      return
    }
    if (!Array.isArray(progData)) {
      setLoadError(progData?.error || 'Could not load courses for offerings')
      setLoadingBase(false)
      return
    }
    if (!Array.isArray(curriculumData)) {
      setLoadError(curriculumData?.error || 'Could not load course curricula')
      setLoadingBase(false)
      return
    }

    const placements = curriculumData.map((placement) => ({
      ...placement,
      year: Number(placement.year),
      semester: Number(placement.semester),
    }))
    const list = Array.isArray(perData)
      ? perData
      : Array.isArray(perData?.periods)
        ? perData.periods
        : []

    setSubjects(subjData.map((subject) => ({ ...subject, status: normalizeStatus(subject.status) })))
    setPrograms(progData.map((program) => ({ ...program, status: normalizeStatus(program.status) })))
    setCurriculumPlacements(placements)
    setPeriods(list)
    const current =
      list.find((period) => String(period.status || '').toUpperCase() === 'CURRENT') || list[0]
    if (current) {
      const key = periodKeyOf(current, 0)
      setSelectedPeriodKey((previous) => previous || key)
    }
    setBaseReady(true)
    setLoadingBase(false)
  }

  async function loadOfferings(periodKey = selectedPeriodKey) {
    setLoadingList(true)
    const query = periodKey ? '?periodKey=' + encodeURIComponent(periodKey) : ''
    const data = await apiFetch('/api/offerings' + query)
    if (Array.isArray(data)) {
      setOfferings(
        data.map((offering) => ({
          ...offering,
          status: normalizeStatus(offering.status, 'OPEN'),
        }))
      )
      setLoadError('')
    } else {
      setLoadError(data?.error || 'Could not load subject offerings')
    }
    setLoadingList(false)
  }

  useEffect(() => {
    loadBase()
  }, [])

  useEffect(() => {
    if (!loadingBase && baseReady) {
      loadOfferings(selectedPeriodKey)
    }
  }, [selectedPeriodKey, loadingBase, baseReady])

  useEffect(() => {
    if (!curriculumCourse) {
      setCurriculumItems([])
      return
    }
    let active = true
    apiFetch('/api/curricula/' + encodeURIComponent(curriculumCourse)).then((data) => {
      if (!active) return
      setCurriculumItems(Array.isArray(data?.items) ? data.items : [])
    })
    return () => {
      active = false
    }
  }, [curriculumCourse])

  const activePeriod = periods.find((p, i) => periodKeyOf(p, i) === selectedPeriodKey)
  const activePeriodLabel = activePeriod ? periodLabelOf(activePeriod) : selectedPeriodKey || 'Current period'
  const activeSubjects = subjects.filter((s) => s.status !== 'INACTIVE')

  const subjectOptions = curriculumCourse
    ? curriculumItems
        .map((item) => {
          const s = subjects.find((sub) => sub.code === item.subjectCode)
          if (!s || s.status === 'INACTIVE') return null
          return {
            ...s,
            hint: `Year ${item.year}, ${semesterText[item.semester] || item.semester}`,
          }
        })
        .filter(Boolean)
    : activeSubjects.map((s) => ({ ...s, hint: '' }))

  function openDrawer(offering) {
    const initial = offering
      ? {
          subjectCode: offering.subjectCode,
          section: offering.section,
          instructor: offering.instructor || '',
          schedule: offering.schedule || '',
          room: offering.room || '',
          maxSlots: String(offering.maxSlots ?? 40),
        }
      : emptyForm
    setForm(initial)
    setFormError('')
    setFieldErrors({})
    setDrawer({ editing: offering, initial })
  }

  const closeDrawer = () => setDrawer(null)

  const dirty =
    drawer !== null &&
    (form.subjectCode !== drawer.initial.subjectCode ||
      form.section !== drawer.initial.section ||
      form.instructor !== drawer.initial.instructor ||
      form.schedule !== drawer.initial.schedule ||
      form.room !== drawer.initial.room ||
      form.maxSlots !== drawer.initial.maxSlots)

  const set = (key) => (e) => {
    const val = key === 'section' ? cleanCode(e.target.value) : e.target.value
    setForm({ ...form, [key]: val })
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setFormError('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')

    const editing = drawer.editing
    if (!editing && !selectedPeriodKey) {
      setFormError('Add or select an academic period before creating an offering.')
      return
    }

    setBusy(true)
    const url = editing ? '/api/offerings/' + encodeURIComponent(editing.id) : '/api/offerings'
    const body = editing
      ? {
          instructor: form.instructor,
          schedule: form.schedule,
          room: form.room,
          maxSlots: Number(form.maxSlots),
        }
      : {
          periodKey: selectedPeriodKey,
          periodLabel: activePeriodLabel,
          subjectCode: form.subjectCode,
          section: form.section,
          instructor: form.instructor,
          schedule: form.schedule,
          room: form.room,
          maxSlots: Number(form.maxSlots),
        }

    const res = await apiFetch(url, {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify(body),
    })
    setBusy(false)

    if (res.error) {
      if (res.field) setFieldErrors((current) => ({ ...current, [res.field]: res.error }))
      else setFormError(res.error)
      return
    }

    toast.success(
      editing
        ? `${editing.subjectCode} (${editing.section}) updated.`
        : `${form.subjectCode} (${form.section}) opened for ${activePeriodLabel}.`
    )
    closeDrawer()
    loadOfferings(selectedPeriodKey)
  }

  async function toggleOpen(offering) {
    if (busy) return
    const nextOpen = offering.status === 'CLOSED'
    setBusy(true)
    const res = await apiFetch('/api/offerings/' + encodeURIComponent(offering.id) + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ open: nextOpen }),
    })
    setBusy(false)
    if (res.error) toast.error(res.error)
    else toast.success(`${offering.subjectCode} (${offering.section}) ${nextOpen ? 'opened' : 'closed'}.`)
    loadOfferings(selectedPeriodKey)
  }

  async function handleDelete(offering) {
    setBusy(true)
    const res = await apiFetch('/api/offerings/' + encodeURIComponent(offering.id), {
      method: 'DELETE',
    })
    setBusy(false)
    if (res.error) toast.error(res.error)
    else toast.success(`${offering.subjectCode} (${offering.section}) removed.`)
    loadOfferings(selectedPeriodKey)
  }

  const q = search.trim().toLowerCase()
  const placementsBySubjectCode = new Map()
  curriculumPlacements.forEach((placement) => {
    if (!placementsBySubjectCode.has(placement.subjectCode)) {
      placementsBySubjectCode.set(placement.subjectCode, [])
    }
    placementsBySubjectCode.get(placement.subjectCode).push(placement)
  })

  const classifiedOfferings = offerings.map((offering) => {
    return {
      ...offering,
      curriculumPlacement: findOfferingCurriculumPlacement(
        offering,
        programs,
        placementsBySubjectCode.get(offering.subjectCode) || []
      ),
    }
  })

  const filteredOfferings = classifiedOfferings.filter((offering) => {
    const matchesSearch =
      !q ||
      String(offering.subjectCode || '').toLowerCase().includes(q) ||
      String(offering.subjectTitle || '').toLowerCase().includes(q) ||
      String(offering.section || '').toLowerCase().includes(q) ||
      String(offering.instructor || '').toLowerCase().includes(q)
    const matchesCourse =
      selectedCourseCode === 'ALL' ||
      (selectedCourseCode === 'UNMAPPED'
        ? !offering.curriculumPlacement
        : offering.curriculumPlacement?.courseCode === selectedCourseCode)
    return matchesSearch && matchesCourse
  })

  const groupedCourseCodes =
    selectedCourseCode === 'ALL'
      ? programs.map((program) => program.code)
      : selectedCourseCode === 'UNMAPPED'
        ? []
        : [selectedCourseCode]

  const groupedCourses = groupedCourseCodes
    .map((courseCode) => {
      const program = programs.find((item) => item.code === courseCode)
      const courseOfferings = filteredOfferings.filter(
        (offering) => offering.curriculumPlacement?.courseCode === courseCode
      )
      const yearLevels = [
        ...new Set(courseOfferings.map((offering) => offering.curriculumPlacement.year)),
      ].sort((first, second) => first - second)
      const yearGroups = yearLevels
        .map((year) => {
          const semesterGroups = [1, 2, 3]
            .map((semester) => ({
              semester,
              offerings: courseOfferings.filter(
                (offering) =>
                  offering.curriculumPlacement.year === year &&
                  offering.curriculumPlacement.semester === semester
              ),
            }))
            .filter((group) => group.offerings.length > 0)
          return { year, semesterGroups }
        })
        .filter((group) => group.semesterGroups.length > 0)
      return {
        courseCode,
        courseName: program?.name || courseCode,
        yearGroups,
      }
    })
    .filter((group) => group.yearGroups.length > 0)

  const unmappedOfferings =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNMAPPED'
      ? filteredOfferings.filter((offering) => !offering.curriculumPlacement)
      : []

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) => field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const fieldError = (key) =>
    fieldErrors[key] ? (
      <span id={`offering-${key}-error`} role="alert" className="text-sm font-normal text-red-600">
        {fieldErrors[key]}
      </span>
    ) : null
  const pageInput =
    'rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'

  function renderOfferingTable(groupOfferings) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-2.5 font-medium">Subject</th>
              <th className="font-medium">Section</th>
              <th className="font-medium">Schedule</th>
              <th className="font-medium">Instructor</th>
              <th className="font-medium">Slots</th>
              <th className="font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {groupOfferings.map((offering) => {
              const closed = offering.status === 'CLOSED'
              const scheduleSlots = Array.isArray(offering.scheduleSlots)
                ? offering.scheduleSlots.filter((slot) => slot && typeof slot === 'object')
                : []
              return (
                <tr
                  key={offering.id}
                  className={'border-b border-line last:border-0 ' + (closed ? 'text-muted' : '')}
                >
                  <td className="px-4 py-3">
                    <span className="font-semibold">{offering.subjectCode}</span> — {offering.subjectTitle}{' '}
                    <span className="text-xs text-muted">({offering.units}u)</span>
                  </td>
                  <td className="font-medium">{offering.section}</td>
                  <td className="text-xs">
                    {scheduleSlots.length > 0 ? (
                      <div className="space-y-1">
                        {scheduleSlots.map((slot, index) => (
                          <div key={index}>
                            <span>
                              {[slot.day, [slot.startTime, slot.endTime].filter(Boolean).join('–')]
                                .filter(Boolean)
                                .join(' · ') || 'Schedule not set'}
                            </span>
                            {slot.room ? <span className="block text-muted">Room: {slot.room}</span> : null}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <>
                        {offering.schedule || '-'}
                        {offering.room ? (
                          <span className="block text-muted">Room: {offering.room}</span>
                        ) : null}
                      </>
                    )}
                  </td>
                  <td>{offering.instructor || '-'}</td>
                  <td>
                    {offering.enrolledCount}/{offering.maxSlots}
                  </td>
                  <td>
                    <span
                      className={
                        'rounded-full px-2.5 py-0.5 text-xs font-medium ' +
                        (closed ? 'bg-surface text-muted' : 'bg-ios-blue/10 text-ios-blue')
                      }
                    >
                      {closed ? 'Closed' : 'Open'}
                    </span>
                  </td>
                  <td className="space-x-4 whitespace-nowrap px-4 text-right">
                    <button type="button" onClick={() => openDrawer(offering)} disabled={busy} className={link}>
                      Edit
                    </button>
                    <button type="button" onClick={() => toggleOpen(offering)} disabled={busy} className={link}>
                      {closed ? 'Open' : 'Close'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(offering)}
                      disabled={busy}
                      className="text-red-600 hover:underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <div>
      <div className="mt-8 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Subject offerings</h2>
          <p className="mt-1 text-sm text-muted">
            Class sections opened for a specific academic period so regular and irregular students can enroll.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openDrawer(null)}
          disabled={loadingBase || activeSubjects.length === 0}
          className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add offering
        </button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        {periods.length > 0 ? (
          <select
            className={pageInput}
            value={selectedPeriodKey}
            onChange={(e) => setSelectedPeriodKey(e.target.value)}
            aria-label="Academic period"
          >
            {periods.map((p, i) => {
              const key = periodKeyOf(p, i)
              return (
                <option key={key} value={key}>
                  {periodLabelOf(p)}
                </option>
              )
            })}
          </select>
        ) : (
          <input
            className={pageInput}
            value={selectedPeriodKey}
            onChange={(e) => setSelectedPeriodKey(e.target.value)}
            placeholder="Period key (e.g. 2026-2027-1)"
            aria-label="Academic period key"
          />
        )}

        <select
          className={pageInput}
          value={selectedCourseCode}
          onChange={(e) => setSelectedCourseCode(e.target.value)}
          aria-label="Filter offerings by course"
        >
          <option value="ALL">All courses</option>
          {programs.map((program) => (
            <option key={program.code} value={program.code}>
              {program.code} — {program.name}
            </option>
          ))}
          <option value="UNMAPPED">Shared / Unmapped</option>
        </select>

        <input
          className={pageInput + ' min-w-0 flex-1'}
          placeholder="Search by subject code, title, section, or teacher"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <p className="mt-2 text-sm text-muted">
        Showing {filteredOfferings.length} of {offerings.length} offerings for {activePeriodLabel}
      </p>

      {loadingBase || loadingList ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          Loading offerings and course curricula...
        </p>
      ) : loadError ? (
        <p role="alert" className="mt-4 rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button
            type="button"
            onClick={baseReady ? () => loadOfferings(selectedPeriodKey) : loadBase}
            className="font-medium text-ios-blue hover:underline"
          >
            Try again
          </button>
        </p>
      ) : offerings.length === 0 ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          No subject offerings for {activePeriodLabel} yet. Click Add offering to open a class section.
        </p>
      ) : filteredOfferings.length === 0 ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          No offerings match your search or course filter.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {groupedCourses.map((courseGroup) => (
            <section
              key={courseGroup.courseCode}
              className="rounded-card border border-line bg-white p-4"
            >
              <h3 className="text-base font-semibold">
                {courseGroup.courseCode} — {courseGroup.courseName}
              </h3>
              <div className="mt-4 space-y-4">
                {courseGroup.yearGroups.map((yearGroup) => (
                  <section key={yearGroup.year}>
                    <h4 className="mb-2 text-sm font-semibold text-muted">Year {yearGroup.year}</h4>
                    <div className="space-y-3">
                      {yearGroup.semesterGroups.map((semesterGroup) => (
                        <section
                          key={semesterGroup.semester}
                          className="overflow-hidden rounded-xl border border-line"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2.5">
                            <h5 className="text-sm font-semibold">
                              {semesterText[semesterGroup.semester]}
                            </h5>
                            <span className="text-xs text-muted">
                              {semesterGroup.offerings.length}{' '}
                              {semesterGroup.offerings.length === 1 ? 'offering' : 'offerings'}
                            </span>
                          </div>
                          {renderOfferingTable(semesterGroup.offerings)}
                        </section>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          ))}

          {unmappedOfferings.length > 0 && (
            <section className="overflow-hidden rounded-card border border-line bg-white">
              <div className="border-b border-line px-4 py-3">
                <h3 className="text-base font-semibold">Shared / Unmapped</h3>
                <p className="mt-1 text-sm text-muted">
                  These offerings do not have one clear course, year, and semester placement.
                </p>
              </div>
              {renderOfferingTable(unmappedOfferings)}
            </section>
          )}
        </div>
      )}

      {drawer && (
        <Drawer
          wide
          title={drawer.editing ? 'Edit offering' : 'Add offering'}
          dirty={dirty}
          busy={busy}
          onClose={closeDrawer}
          footer={({ requestClose }) => (
            <>
              <button
                type="button"
                onClick={requestClose}
                disabled={busy}
                className="flex-1 rounded-full border border-line py-2.5 font-medium hover:bg-surface disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="offering-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : drawer.editing ? 'Save changes' : 'Add offering'}
              </button>
            </>
          )}
        >
          <form id="offering-form" onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}

            {!drawer.editing ? (
              <>
                <div className="rounded-xl bg-surface p-3.5 text-xs text-muted">
                  <p className="font-medium text-ink">Academic period: {activePeriodLabel}</p>
                  {programs.length > 0 && (
                    <label className="mt-2 flex flex-col gap-1">
                      <span>Quick-filter subjects by course curriculum (optional)</span>
                      <select
                        className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none"
                        value={curriculumCourse}
                        onChange={(e) => {
                          setCurriculumCourse(e.target.value)
                          setForm({ ...form, subjectCode: '' })
                        }}
                      >
                        <option value="">All active catalog subjects (any course / irregular)</option>
                        {programs.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.code} — {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                <label className={label}>
                  Subject
                  <select
                    className={fieldClass('subjectCode')}
                    value={form.subjectCode}
                    onChange={set('subjectCode')}
                    aria-invalid={Boolean(fieldErrors.subjectCode)}
                    aria-describedby={fieldErrors.subjectCode ? 'offering-subject-error' : undefined}
                    required
                  >
                    <option value="">Choose a subject</option>
                    {subjectOptions.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.title} ({s.units}u){s.hint ? ` · ${s.hint}` : ''}
                      </option>
                    ))}
                  </select>
                  {fieldErrors.subjectCode && (
                    <span id="offering-subject-error" role="alert" className="text-sm font-normal text-red-600">
                      {fieldErrors.subjectCode}
                    </span>
                  )}
                </label>

                <div className="grid grid-cols-2 gap-4">
                  <label className={label}>
                    Section code
                    <input
                      className={fieldClass('section')}
                      placeholder="e.g. BSIT-101"
                      value={form.section}
                      onChange={set('section')}
                      maxLength={20}
                      aria-invalid={Boolean(fieldErrors.section)}
                      aria-describedby={fieldErrors.section ? 'offering-section-error' : undefined}
                      required
                    />
                    {fieldErrors.section && (
                      <span id="offering-section-error" role="alert" className="text-sm font-normal text-red-600">
                        {fieldErrors.section}
                      </span>
                    )}
                  </label>
                  <label className={label}>
                    Max slots
                    <input
                      className={fieldClass('maxSlots')}
                      type="number"
                      min="1"
                      max="200"
                      value={form.maxSlots}
                      onChange={set('maxSlots')}
                      aria-invalid={Boolean(fieldErrors.maxSlots)}
                      aria-describedby={fieldErrors.maxSlots ? 'offering-maxSlots-error' : undefined}
                      required
                    />
                    {fieldError('maxSlots')}
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl bg-surface px-4 py-3 text-sm">
                  <span className="font-semibold">{drawer.editing.subjectCode}</span> —{' '}
                  {drawer.editing.subjectTitle}{' '}
                  <span className="text-muted">
                    · Section {drawer.editing.section} · {drawer.editing.periodLabel}
                  </span>
                </div>
                <label className={label}>
                  Max slots
                  <input
                    className={fieldClass('maxSlots')}
                    type="number"
                    min={Math.max(1, drawer.editing.enrolledCount || 1)}
                    max="200"
                    value={form.maxSlots}
                    onChange={set('maxSlots')}
                    aria-invalid={Boolean(fieldErrors.maxSlots)}
                    aria-describedby={fieldErrors.maxSlots ? 'offering-maxSlots-error' : undefined}
                    required
                  />
                  {fieldError('maxSlots')}
                </label>
              </>
            )}

            <label className={label}>
              Instructor (optional)
              <input
                className={fieldClass('instructor')}
                placeholder="e.g. Prof. Santos"
                value={form.instructor}
                onChange={set('instructor')}
                maxLength={100}
                aria-invalid={Boolean(fieldErrors.instructor)}
                aria-describedby={fieldErrors.instructor ? 'offering-instructor-error' : undefined}
              />
              {fieldError('instructor')}
            </label>

            <div className="grid grid-cols-2 gap-4">
              <label className={label}>
                Schedule (optional)
                <input
                  className={fieldClass('schedule')}
                  placeholder="e.g. MWF 8:00 AM - 9:00 AM"
                  value={form.schedule}
                  onChange={set('schedule')}
                  maxLength={120}
                  aria-invalid={Boolean(fieldErrors.schedule)}
                  aria-describedby={fieldErrors.schedule ? 'offering-schedule-error' : undefined}
                />
                {fieldError('schedule')}
              </label>
              <label className={label}>
                Room (optional)
                <input
                  className={fieldClass('room')}
                  placeholder="e.g. Room 302"
                  value={form.room}
                  onChange={set('room')}
                  maxLength={60}
                  aria-invalid={Boolean(fieldErrors.room)}
                  aria-describedby={fieldErrors.room ? 'offering-room-error' : undefined}
                />
                {fieldError('room')}
              </label>
            </div>
          </form>
        </Drawer>
      )}

      {deleteTarget && (
        <ConfirmDialog
          title={`Delete ${deleteTarget.subjectCode} (${deleteTarget.section})?`}
          message="This permanently removes this class offering. Use it only to fix a mistake; close it instead if students already enrolled."
          confirmLabel="Delete permanently"
          danger
          requireText={deleteTarget.section}
          onConfirm={() => {
            const target = deleteTarget
            setDeleteTarget(null)
            handleDelete(target)
          }}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  )
}
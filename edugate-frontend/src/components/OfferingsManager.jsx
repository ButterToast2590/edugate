import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'

const cleanCode = (v) => v.toUpperCase().replace(/[^A-Z0-9-]/g, '')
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
  const [curriculumCourse, setCurriculumCourse] = useState('')
  const [curriculumItems, setCurriculumItems] = useState([])

  const [offerings, setOfferings] = useState([])
  const [loadingBase, setLoadingBase] = useState(true)
  const [loadingList, setLoadingList] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState(false)

  const [drawer, setDrawer] = useState(null) 
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [deleteTarget, setDeleteTarget] = useState(null)

  async function loadBase() {
    setLoadingBase(true)
    const [perData, subjData, progData] = await Promise.all([
      apiFetch('/api/academic-periods'),
      apiFetch('/api/subjects'),
      apiFetch('/api/programs'),
    ])

    if (Array.isArray(subjData)) setSubjects(subjData)
    if (Array.isArray(progData)) setPrograms(progData)

    const list = Array.isArray(perData)
      ? perData
      : Array.isArray(perData?.periods)
        ? perData.periods
        : []

    if (Array.isArray(subjData)) {
      setPeriods(list)
      setLoadError('')
      const current =
        list.find((p) => String(p.status || '').toUpperCase() === 'CURRENT') || list[0]
      if (current) {
        const key = periodKeyOf(current, 0)
        setSelectedPeriodKey((prev) => prev || key)
      }
    } else {
      setLoadError(subjData?.error || 'Could not load offering setup data')
    }
    setLoadingBase(false)
  }

  async function loadOfferings(periodKey = selectedPeriodKey) {
    setLoadingList(true)
    const query = periodKey ? '?periodKey=' + encodeURIComponent(periodKey) : ''
    const data = await apiFetch('/api/offerings' + query)
    if (Array.isArray(data)) {
      setOfferings(data)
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
    if (!loadingBase) {
      loadOfferings(selectedPeriodKey)
    }
  }, [selectedPeriodKey, loadingBase])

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
      setFormError(res.error)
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
  const visible = offerings.filter(
    (o) =>
      !q ||
      o.subjectCode.toLowerCase().includes(q) ||
      o.subjectTitle.toLowerCase().includes(q) ||
      o.section.toLowerCase().includes(q) ||
      o.instructor.toLowerCase().includes(q)
  )

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const pageInput =
    'rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'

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

        <input
          className={pageInput + ' min-w-0 flex-1'}
          placeholder="Search by subject code, title, section, or teacher"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <p className="mt-2 text-sm text-muted">
        Showing {visible.length} of {offerings.length} offerings for {activePeriodLabel}
      </p>

      <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-3 font-medium">Subject</th>
              <th className="font-medium">Section</th>
              <th className="font-medium">Schedule</th>
              <th className="font-medium">Instructor</th>
              <th className="font-medium">Slots</th>
              <th className="font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((o) => {
              const closed = o.status === 'CLOSED'
              return (
                <tr key={o.id} className={'border-b border-line last:border-0 ' + (closed ? 'text-muted' : '')}>
                  <td className="px-4 py-3">
                    <span className="font-semibold">{o.subjectCode}</span> — {o.subjectTitle}{' '}
                    <span className="text-xs text-muted">({o.units}u)</span>
                  </td>
                  <td className="font-medium">{o.section}</td>
                  <td className="text-xs">
                    {o.schedule || '-'}
                    {o.room ? <span className="block text-muted">Room: {o.room}</span> : null}
                  </td>
                  <td>{o.instructor || '-'}</td>
                  <td>
                    {o.enrolledCount}/{o.maxSlots}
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
                    <button type="button" onClick={() => openDrawer(o)} disabled={busy} className={link}>
                      Edit
                    </button>
                    <button type="button" onClick={() => toggleOpen(o)} disabled={busy} className={link}>
                      {closed ? 'Open' : 'Close'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(o)}
                      disabled={busy}
                      className="text-red-600 hover:underline disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              )
            })}
            {(loadingBase || loadingList) && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">
                  Loading...
                </td>
              </tr>
            )}
            {!loadingBase && !loadingList && loadError && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-red-600">
                  {loadError}{' '}
                  <button type="button" onClick={() => loadOfferings(selectedPeriodKey)} className="font-medium text-ios-blue hover:underline">
                    Try again
                  </button>
                </td>
              </tr>
            )}
            {!loadingBase && !loadingList && !loadError && offerings.length === 0 && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">
                  No subject offerings for {activePeriodLabel} yet. Click Add offering to open a class section.
                </td>
              </tr>
            )}
            {!loadingBase && !loadingList && !loadError && offerings.length > 0 && visible.length === 0 && (
              <tr>
                <td colSpan="7" className="px-4 py-6 text-muted">
                  No offerings match your search.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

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
                    className={field}
                    value={form.subjectCode}
                    onChange={set('subjectCode')}
                    required
                  >
                    <option value="">Choose a subject</option>
                    {subjectOptions.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.code} — {s.title} ({s.units}u){s.hint ? ` · ${s.hint}` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 gap-4">
                  <label className={label}>
                    Section code
                    <input
                      className={field}
                      placeholder="e.g. BSIT-101"
                      value={form.section}
                      onChange={set('section')}
                      maxLength={20}
                      required
                    />
                  </label>
                  <label className={label}>
                    Max slots
                    <input
                      className={field}
                      type="number"
                      min="1"
                      max="200"
                      value={form.maxSlots}
                      onChange={set('maxSlots')}
                      required
                    />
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
                    className={field}
                    type="number"
                    min={Math.max(1, drawer.editing.enrolledCount || 1)}
                    max="200"
                    value={form.maxSlots}
                    onChange={set('maxSlots')}
                    required
                  />
                </label>
              </>
            )}

            <label className={label}>
              Instructor (optional)
              <input
                className={field}
                placeholder="e.g. Prof. Santos"
                value={form.instructor}
                onChange={set('instructor')}
                maxLength={100}
              />
            </label>

            <div className="grid grid-cols-2 gap-4">
              <label className={label}>
                Schedule (optional)
                <input
                  className={field}
                  placeholder="e.g. MWF 8:00 AM - 9:00 AM"
                  value={form.schedule}
                  onChange={set('schedule')}
                  maxLength={120}
                />
              </label>
              <label className={label}>
                Room (optional)
                <input
                  className={field}
                  placeholder="e.g. Room 302"
                  value={form.room}
                  onChange={set('room')}
                  maxLength={60}
                />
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
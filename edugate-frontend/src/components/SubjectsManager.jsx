import { useEffect, useRef, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared from 'edugate-shared'

const MAX_PREREQUISITES = 10
const emptyForm = { code: '', title: '', units: '', prerequisites: [] }
const { cleanCode, normalizeStatus } = shared
const semesterLabel = { 1: '1st Semester', 2: '2nd Semester', 3: 'Summer' }
const grade = (g) => Number(g).toFixed(2)
const prereqKey = (list) => list.map((p) => p.code + ':' + Number(p.minGrade)).join(',')

export default function SubjectsManager() {
  const toast = useToast()
  const [subjects, setSubjects] = useState([])
  const [programs, setPrograms] = useState([])
  const [curriculumPlacements, setCurriculumPlacements] = useState([])
  const [selectedCourseCode, setSelectedCourseCode] = useState('ALL')
  const [gradeScale, setGradeScale] = useState({ options: [3], defaultGrade: 3 })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [drawer, setDrawer] = useState(null) // { editing: subject or null, initial: form values }
  const [form, setForm] = useState(emptyForm)
  const [pick, setPick] = useState({ code: '', minGrade: '3' })
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ACTIVE')
  const [confirm, setConfirm] = useState(null) // { kind: 'delete' | 'deactivate' | 'duplicateTitle', item?, match? }
  const errorRef = useRef(null)

  async function load() {
    setLoading(true)
    const [subjectData, programData, curriculumData] = await Promise.all([
      apiFetch('/api/subjects'),
      apiFetch('/api/programs'),
      apiFetch('/api/curricula'),
    ])

    if (!Array.isArray(subjectData)) {
      setLoadError(subjectData?.error || 'Could not load subjects')
      setLoading(false)
      return
    }
    if (!Array.isArray(programData)) {
      setLoadError(programData?.error || 'Could not load courses')
      setLoading(false)
      return
    }

    if (!Array.isArray(curriculumData)) {
      setLoadError(curriculumData?.error || 'Could not load course curricula')
      setLoading(false)
      return
    }

    const placements = curriculumData.map((placement) => ({
      ...placement,
      year: Number(placement.year),
      semester: Number(placement.semester),
    }))
    setSubjects(subjectData.map((subject) => ({ ...subject, status: normalizeStatus(subject.status) })))
    setPrograms(programData.map((program) => ({ ...program, status: normalizeStatus(program.status) })))
    setCurriculumPlacements(placements)
    setLoadError('')
    setLoading(false)
  }

  useEffect(() => {
    async function init() {
      // Ask for both at the same time, so the page waits for one round trip instead of two
      const [scale] = await Promise.all([apiFetch('/api/subjects/grade-options'), load()])
      if (scale.options) {
        setGradeScale(scale)
        setPick({ code: '', minGrade: String(scale.defaultGrade) })
      } else {
        toast.error(scale.error || 'Could not load the grading scale')
      }
    }
    init()
  }, [])

  // Keep a red message in view if the panel is scrolled
  useEffect(() => {
    if (formError) errorRef.current?.scrollIntoView({ block: 'nearest' })
  }, [formError])

  function openDrawer(subject) {
    const initial = subject
      ? {
          code: subject.code,
          title: subject.title,
          units: String(subject.units),
          prerequisites: subject.prerequisites.map((p) => ({ ...p })),
        }
      : emptyForm
    setForm({ ...initial, prerequisites: initial.prerequisites.map((p) => ({ ...p })) })
    setPick({ code: '', minGrade: String(gradeScale.defaultGrade) })
    setFormError('')
    setFieldErrors({})
    setDrawer({ editing: subject, initial })
  }

  const closeDrawer = () => setDrawer(null)

  // A prerequisite that is chosen but not added yet also counts as unsaved
  const dirty =
    drawer !== null &&
    (form.code !== drawer.initial.code ||
      form.title !== drawer.initial.title ||
      form.units !== drawer.initial.units ||
      prereqKey(form.prerequisites) !== prereqKey(drawer.initial.prerequisites) ||
      pick.code !== '')

  const titleOf = (code) => subjects.find((s) => s.code === code)?.title || ''

  // Only active subjects, not the subject being edited, and not already added
  const pickable = subjects.filter(
    (s) =>
      s.status === 'ACTIVE' &&
      s.code !== form.code &&
      !form.prerequisites.some((p) => p.code === s.code)
  )

  const set = (key) => (e) => {
    const value = key === 'code' ? cleanCode(e.target.value) : e.target.value
    setForm({ ...form, [key]: value })
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setFormError('')
  }

  function addPrerequisite() {
    if (!pick.code) {
      setFormError('Choose a subject to add as a prerequisite.')
      return
    }
    if (form.prerequisites.length >= MAX_PREREQUISITES) {
      setFormError('A subject can have at most ' + MAX_PREREQUISITES + ' prerequisites.')
      return
    }
    setForm({
      ...form,
      prerequisites: [...form.prerequisites, { code: pick.code, minGrade: Number(pick.minGrade) }],
    })
    setFieldErrors((current) => ({ ...current, prerequisites: '' }))
    setPick({ ...pick, code: '' })
    setFormError('')
  }

  function removePrerequisite(code) {
    setForm({ ...form, prerequisites: form.prerequisites.filter((p) => p.code !== code) })
    setFieldErrors((current) => ({ ...current, prerequisites: '' }))
    setFormError('')
  }

  const normalizedTitle = form.title.trim().replace(/\s+/g, ' ').toLowerCase()
  const duplicateTitleMatch =
    normalizedTitle.length >= 3
      ? subjects.find(
          (s) =>
            s.code !== (drawer?.editing?.code || form.code) &&
            s.title.trim().replace(/\s+/g, ' ').toLowerCase() === normalizedTitle
        )
      : null

  async function saveSubject() {
    setBusy(true)
    const editing = drawer.editing
    const data = await apiFetch(editing ? '/api/subjects/' + editing.code : '/api/subjects', {
      method: editing ? 'PATCH' : 'POST',
      body: JSON.stringify({
        code: form.code,
        title: form.title,
        units: Number(form.units),
        prerequisites: form.prerequisites,
      }),
    })
    setBusy(false)
    if (data.error) {
      if (data.field) setFieldErrors((current) => ({ ...current, [data.field]: data.error }))
      else setFormError(data.error)
      return
    }
    toast.success(form.code + (editing ? ' updated.' : ' added.'))
    closeDrawer()
    load()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')

    if (pick.code) {
      setFormError(
        pick.code + ' is chosen but not added yet. Click Add prerequisite to include it, or clear the choice.'
      )
      return
    }
    if (form.prerequisites.some((p) => p.code === form.code)) {
      setFormError('A subject cannot be its own prerequisite.')
      return
    }

    if (duplicateTitleMatch) {
      setConfirm({ kind: 'duplicateTitle', match: duplicateTitleMatch })
      return
    }

    await saveSubject()
  }

  async function changeStatus(s, activate) {
    setBusy(true)
    const data = await apiFetch('/api/subjects/' + s.code + '/status', {
      method: 'PATCH',
      body: JSON.stringify({ active: activate }),
    })
    setBusy(false)
    if (data.error) toast.error(data.error)
    else toast.success(s.code + (activate ? ' activated.' : ' deactivated.'))
    load()
  }

  function toggleStatus(s) {
    if (busy) return
    if (s.status === 'INACTIVE') changeStatus(s, true)
    else setConfirm({ kind: 'deactivate', item: s })
  }

  async function deleteSubject(s) {
    setBusy(true)
    const data = await apiFetch('/api/subjects/' + s.code, { method: 'DELETE' })
    setBusy(false)
    if (data.error) toast.error(data.error)
    else toast.success(s.code + ' deleted.')
    load()
  }

  async function handleConfirm() {
    const { kind, item } = confirm
    setConfirm(null)
    if (kind === 'delete') await deleteSubject(item)
    else if (kind === 'deactivate') await changeStatus(item, false)
    else if (kind === 'duplicateTitle') await saveSubject()
  }

  const q = search.trim().toLowerCase()
  const placementsBySubjectCode = new Map()
  curriculumPlacements.forEach((placement) => {
    if (!placementsBySubjectCode.has(placement.subjectCode)) {
      placementsBySubjectCode.set(placement.subjectCode, [])
    }
    placementsBySubjectCode.get(placement.subjectCode).push(placement)
  })

  const filteredSubjects = subjects.filter((subject) => {
    const matchesStatus = statusFilter === 'ALL' || subject.status === statusFilter
    const matchesSearch =
      !q || subject.code.toLowerCase().includes(q) || subject.title.toLowerCase().includes(q)
    const placements = placementsBySubjectCode.get(subject.code) || []
    const matchesCourse =
      selectedCourseCode === 'ALL' ||
      (selectedCourseCode === 'UNASSIGNED'
        ? placements.length === 0
        : placements.some((placement) => placement.courseCode === selectedCourseCode))
    return matchesStatus && matchesSearch && matchesCourse
  })
  const filteredSubjectsByCode = new Map(filteredSubjects.map((subject) => [subject.code, subject]))

  const courseCodes =
    selectedCourseCode === 'ALL'
      ? programs.map((program) => program.code)
      : selectedCourseCode === 'UNASSIGNED'
        ? []
        : [selectedCourseCode]

  const groupedCourses = courseCodes
    .map((courseCode) => {
      const program = programs.find((item) => item.code === courseCode)
      const coursePlacements = curriculumPlacements.filter((item) => item.courseCode === courseCode)
      const yearLevels = [...new Set(coursePlacements.map((item) => item.year))].sort((a, b) => a - b)
      const yearGroups = yearLevels
        .map((year) => {
          const semesterGroups = [1, 2, 3]
            .map((semester) => {
              const subjectCodes = [
                ...new Set(
                  coursePlacements
                    .filter((item) => item.year === year && item.semester === semester)
                    .map((item) => item.subjectCode)
                ),
              ]
              return {
                semester,
                subjects: subjectCodes
                  .map((subjectCode) => filteredSubjectsByCode.get(subjectCode))
                  .filter(Boolean),
              }
            })
            .filter((group) => group.subjects.length > 0)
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

  const unassignedSubjects =
    selectedCourseCode === 'ALL' || selectedCourseCode === 'UNASSIGNED'
      ? filteredSubjects.filter((subject) => !placementsBySubjectCode.has(subject.code))
      : []

  const fieldBase =
    'rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const field = 'w-full ' + fieldBase
  const fieldClass = (key) => field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const pageInput =
    'rounded-xl border border-line bg-white px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'

  function renderSubjectTable(groupSubjects) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-2.5 font-medium">Code</th>
              <th className="font-medium">Title</th>
              <th className="font-medium">Units</th>
              <th className="font-medium">Prerequisites</th>
              <th className="font-medium">Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {groupSubjects.map((subject) => {
              const inactive = subject.status === 'INACTIVE'
              return (
                <tr
                  key={subject.code}
                  className={'border-b border-line last:border-0 ' + (inactive ? 'text-muted' : '')}
                >
                  <td className="px-4 py-3 font-semibold">{subject.code}</td>
                  <td>{subject.title}</td>
                  <td>{subject.units}</td>
                  <td>
                    {subject.prerequisites.length
                      ? subject.prerequisites
                          .map((prerequisite) => prerequisite.code + ' (' + grade(prerequisite.minGrade) + ')')
                          .join(', ')
                      : 'None'}
                  </td>
                  <td>
                    <span
                      className={
                        'rounded-full px-2.5 py-0.5 text-xs font-medium ' +
                        (inactive ? 'bg-surface text-muted' : 'bg-ios-blue/10 text-ios-blue')
                      }
                    >
                      {inactive ? 'Inactive' : 'Active'}
                    </span>
                  </td>
                  <td className="space-x-4 whitespace-nowrap px-4 text-right">
                    <button onClick={() => openDrawer(subject)} disabled={busy} className={link}>
                      Edit
                    </button>
                    <button onClick={() => toggleStatus(subject)} disabled={busy} className={link}>
                      {inactive ? 'Activate' : 'Deactivate'}
                    </button>
                    <button
                      onClick={() => setConfirm({ kind: 'delete', item: subject })}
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
          <h2 className="text-xl font-semibold">Subjects</h2>
          <p className="mt-1 text-sm text-muted">
            The subject catalog. Which subjects belong to which course is set in the curriculum.
          </p>
        </div>
        <button
          onClick={() => openDrawer(null)}
          className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark"
        >
          Add subject
        </button>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          className={pageInput + ' min-w-0 flex-1'}
          placeholder="Search by code or title"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className={pageInput}
          aria-label="Filter subjects by course"
          value={selectedCourseCode}
          onChange={(e) => setSelectedCourseCode(e.target.value)}
        >
          <option value="ALL">All courses</option>
          {programs.map((program) => (
            <option key={program.code} value={program.code}>
              {program.code} — {program.name}
            </option>
          ))}
          <option value="UNASSIGNED">Not in any curriculum</option>
        </select>
        <select
          className={pageInput}
          aria-label="Filter subjects by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="ACTIVE">Active only</option>
          <option value="INACTIVE">Inactive only</option>
          <option value="ALL">All</option>
        </select>
      </div>
      <p className="mt-2 text-sm text-muted">
        Showing {filteredSubjects.length} of {subjects.length} subjects
      </p>

      {loading ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          Loading subjects and curricula...
        </p>
      ) : loadError ? (
        <p role="alert" className="mt-4 rounded-card border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button onClick={load} className="font-medium text-ios-blue hover:underline">
            Try again
          </button>
        </p>
      ) : subjects.length === 0 ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          No subjects yet. Click Add subject to create the first one.
        </p>
      ) : filteredSubjects.length === 0 ? (
        <p className="mt-4 rounded-card border border-line bg-white px-4 py-6 text-sm text-muted">
          No subjects match your search or filters.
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
                              {semesterLabel[semesterGroup.semester]}
                            </h5>
                            <span className="text-xs text-muted">
                              {semesterGroup.subjects.length}{' '}
                              {semesterGroup.subjects.length === 1 ? 'subject' : 'subjects'}
                            </span>
                          </div>
                          {renderSubjectTable(semesterGroup.subjects)}
                        </section>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </section>
          ))}

          {unassignedSubjects.length > 0 && (
            <section className="overflow-hidden rounded-card border border-line bg-white">
              <div className="border-b border-line px-4 py-3">
                <h3 className="text-base font-semibold">Not in any curriculum</h3>
                <p className="mt-1 text-sm text-muted">
                  These subjects are not currently placed in a course curriculum.
                </p>
              </div>
              {renderSubjectTable(unassignedSubjects)}
            </section>
          )}
        </div>
      )}

      {drawer && (
        <Drawer
          wide
          title={drawer.editing ? 'Edit subject' : 'Add subject'}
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
                form="subject-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : drawer.editing ? 'Save changes' : 'Add subject'}
              </button>
            </>
          )}
        >
          <form id="subject-form" onSubmit={handleSubmit} className="space-y-4">
            {formError && (
              <p ref={errorRef} role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}

            <div className="grid grid-cols-2 items-start gap-4">
              <label className={label}>
                Subject code
                <input
                  className={fieldClass('code')}
                  placeholder="e.g. IT101"
                  value={form.code}
                  onChange={set('code')}
                  maxLength={15}
                  minLength={2}
                  disabled={drawer.editing !== null}
                  aria-invalid={Boolean(fieldErrors.code)}
                  aria-describedby={fieldErrors.code ? 'subject-code-error' : undefined}
                  required
                />
                {fieldErrors.code && (
                  <span id="subject-code-error" role="alert" className="text-sm font-normal text-red-600">
                    {fieldErrors.code}
                  </span>
                )}
                {!drawer.editing && (
                  <span className="text-xs font-normal text-muted">
                    Cannot be changed after saving, so double-check it.
                  </span>
                )}
              </label>
              <label className={label}>
                Units
                <input
                  className={fieldClass('units')}
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="12"
                  placeholder="e.g. 3"
                  value={form.units}
                  onChange={set('units')}
                  aria-invalid={Boolean(fieldErrors.units)}
                  aria-describedby={fieldErrors.units ? 'subject-units-error' : undefined}
                  required
                />
                {fieldErrors.units && (
                  <span id="subject-units-error" role="alert" className="text-sm font-normal text-red-600">
                    {fieldErrors.units}
                  </span>
                )}
              </label>
            </div>

            <label className={label}>
              Title
              <input
                className={fieldClass('title')}
                placeholder="e.g. Introduction to Computing"
                value={form.title}
                onChange={set('title')}
                maxLength={120}
                minLength={3}
                autoFocus={drawer.editing !== null}
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={fieldErrors.title ? 'subject-title-error' : undefined}
                required
              />
              {fieldErrors.title && (
                <span id="subject-title-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.title}
                </span>
              )}
              {duplicateTitleMatch && (
                <span className="text-xs font-normal text-amber-700">
                  {duplicateTitleMatch.code} already uses this title ({duplicateTitleMatch.units} units).
                </span>
              )}
            </label>

            <div>
              <p className="text-sm font-medium">Prerequisites (optional)</p>
              {fieldErrors.prerequisites && (
                <p role="alert" className="mt-1 text-sm font-normal text-red-600">
                  {fieldErrors.prerequisites}
                </p>
              )}
              <div className="mt-1.5 flex flex-wrap gap-3">
                <select
                  className={fieldBase + ' min-w-0 flex-1'}
                  value={pick.code}
                  onChange={(e) => setPick({ ...pick, code: e.target.value })}
                  aria-label="Prerequisite subject"
                >
                  <option value="">
                    {pickable.length ? 'Choose a subject' : 'No other active subjects to choose from'}
                  </option>
                  {pickable.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} - {s.title}
                    </option>
                  ))}
                </select>
                <select
                  className={fieldBase}
                  value={pick.minGrade}
                  onChange={(e) => setPick({ ...pick, minGrade: e.target.value })}
                  aria-label="Required grade"
                >
                  {gradeScale.options.map((g) => (
                    <option key={g} value={g}>
                      {grade(g)} or better{g === gradeScale.defaultGrade ? ' (passing)' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={addPrerequisite}
                  className="rounded-full border border-ios-blue px-4 py-2 text-sm font-medium text-ios-blue hover:bg-ios-blue/10"
                >
                  Add prerequisite
                </button>
              </div>

              {form.prerequisites.length > 0 && (
                <ul className="mt-3 space-y-2 text-sm">
                  {form.prerequisites.map((p) => (
                    <li key={p.code} className="flex items-center justify-between rounded-xl bg-surface px-3 py-2">
                      <span>
                        <span className="font-semibold">{p.code}</span>
                        {titleOf(p.code) && ' - ' + titleOf(p.code)}
                        <span className="text-muted"> (grade {grade(p.minGrade)} or better)</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => removePrerequisite(p.code)}
                        className="text-red-600 hover:underline"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </form>
        </Drawer>
      )}

      {confirm && (
        <ConfirmDialog
          title={
            confirm.kind === 'duplicateTitle'
              ? 'Save subject with matching title?'
              : (confirm.kind === 'delete' ? 'Delete ' : 'Deactivate ') + confirm.item.code + '?'
          }
          message={
            confirm.kind === 'duplicateTitle'
              ? confirm.match.code +
                ' already uses the title "' +
                confirm.match.title +
                '" (' +
                confirm.match.units +
                ' units). Continue only if this is a separate subject code that intentionally shares the same title.'
              : confirm.kind === 'delete'
                ? 'This permanently deletes the subject and cannot be undone. Use it only to remove a mistake. If the subject is used anywhere, deactivate it instead.'
                : 'It can no longer be added as a prerequisite or offered. Existing records are kept, and you can activate it again later.'
          }
          confirmLabel={
            confirm.kind === 'duplicateTitle'
              ? 'Continue and save'
              : confirm.kind === 'delete'
                ? 'Delete permanently'
                : 'Deactivate'
          }
          danger={confirm.kind !== 'duplicateTitle'}
          requireText={confirm.kind === 'delete' ? confirm.item.code : ''}
          onConfirm={handleConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
    </div>
  )
}
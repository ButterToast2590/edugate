import { useEffect, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { normalizeStatus } from '../lib/status'

const semesterLabel = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const fmtGrade = (g) => Number(g).toFixed(2)
const { cleanCode, HttpError, readSubjectCode } = shared

export default function CurriculumManager() {
  const toast = useToast()
  const [programs, setPrograms] = useState([])
  const [subjects, setSubjects] = useState([])
  const [selectedCourse, setSelectedCourse] = useState('')
  const [curriculum, setCurriculum] = useState(null)
  const [loadingBase, setLoadingBase] = useState(true)
  const [loadingCurr, setLoadingCurr] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [curriculumLoadError, setCurriculumLoadError] = useState('')
  const [busy, setBusy] = useState(false)

  // Add to curriculum form state
  const [subjectCode, setSubjectCode] = useState('')
  const [year, setYear] = useState('1')
  const [semester, setSemester] = useState('1')
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [addDrawer, setAddDrawer] = useState(null) // { initial: { subjectCode, year, semester } }

  // Direct subject lookup across courses
  const [lookupCode, setLookupCode] = useState('')
  const [lookupResult, setLookupResult] = useState(null)
  const [lookupError, setLookupError] = useState('')
  const [lookupFieldError, setLookupFieldError] = useState('')

  // Move slot drawer & remove confirm
  const [moveDrawer, setMoveDrawer] = useState(null) // { item, initial: { year, semester } }
  const [moveForm, setMoveForm] = useState({ year: '1', semester: '1' })
  const [moveError, setMoveError] = useState('')
  const [moveFieldErrors, setMoveFieldErrors] = useState({})
  const [removeItem, setRemoveItem] = useState(null)

  async function loadBase() {
    setLoadingBase(true)
    setCurriculumLoadError('')
    setCurriculum(null)
    try {
      const [programData, subjectData] = await Promise.all([
        apiFetch('/api/programs'),
        apiFetch('/api/subjects'),
      ])
      if (Array.isArray(programData) && Array.isArray(subjectData)) {
        setPrograms(
          programData.map((program) => ({ ...program, status: normalizeStatus(program.status) }))
        )
        setSubjects(
          subjectData.map((subject) => ({ ...subject, status: normalizeStatus(subject.status) }))
        )
        setLoadError('')
        setSelectedCourse((previous) =>
          programData.some((program) => program.code === previous) ? previous : ''
        )
      } else {
        setLoadError(
          programData?.error || subjectData?.error || 'Could not load courses and subjects'
        )
      }
    } catch (error) {
      console.error('Could not load curriculum setup data:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingBase(false)
    }
  }

  async function loadCurriculum(code = selectedCourse) {
    setCurriculumLoadError('')
    setCurriculum(null)
    if (!code) return
    setLoadingCurr(true)
    try {
      const data = await apiFetch('/api/curricula/' + encodeURIComponent(code))
      if (data?.httpStatus === 404) {
        setCurriculum({ items: [], totalCurriculumUnits: 0 })
      } else if (data && Array.isArray(data.items)) {
        setCurriculum(data)
        setCurriculumLoadError('')
      } else {
        setCurriculumLoadError(data?.error || 'Could not load curriculum')
      }
    } catch (error) {
      console.error('Could not load curriculum for ' + code + ':', error)
      setCurriculumLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingCurr(false)
    }
  }

  useEffect(() => {
    loadBase()
  }, [])

  useEffect(() => {
    if (!selectedCourse) return
    setFormError('')
    setYear('1')
    setSemester('1')
    loadCurriculum(selectedCourse)
  }, [selectedCourse])

  const activeCourse = programs.find((p) => p.code === selectedCourse)
  const maxYears = activeCourse?.years || 4
  const inCurriculum = new Set((curriculum?.items || []).map((x) => x.subjectCode))
  const availableSubjects = subjects.filter((s) => s.status !== 'INACTIVE' && !inCurriculum.has(s.code))

  function openAddDrawer() {
    if (busy || !selectedCourse || loadingCurr || curriculumLoadError || availableSubjects.length === 0) {
      return
    }
    const initial = { subjectCode: '', year: '1', semester: '1' }
    setSubjectCode(initial.subjectCode)
    setYear(initial.year)
    setSemester(initial.semester)
    setFormError('')
    setFieldErrors({})
    setAddDrawer({ initial })
  }

  function closeAddDrawer() {
    setAddDrawer(null)
    setFormError('')
    setFieldErrors({})
  }

  const addDirty =
    addDrawer !== null &&
    (subjectCode !== addDrawer.initial.subjectCode ||
      year !== addDrawer.initial.year ||
      semester !== addDrawer.initial.semester)

  async function handleAdd(e) {
    e.preventDefault()
    if (busy || !selectedCourse || !addDrawer) return
    setFormError('')
    setFieldErrors({})
    if (!subjectCode) {
      setFieldErrors({ subjectCode: 'Choose a subject to add.' })
      return
    }
    setBusy(true)
    const res = await apiFetch('/api/curricula/' + selectedCourse + '/items', {
      method: 'POST',
      body: JSON.stringify({
        subjectCode,
        year: Number(year),
        semester: Number(semester),
      }),
    })
    setBusy(false)
    if (res.error) {
      if (['subjectCode', 'year', 'semester'].includes(res.field)) {
        setFieldErrors({ [res.field]: res.error })
      } else {
        setFormError(res.error)
      }
      return
    }
    toast.success(subjectCode + ' added to ' + selectedCourse + ' curriculum.')
    setSubjectCode('')
    setYear('1')
    setSemester('1')
    closeAddDrawer()
    loadCurriculum(selectedCourse)
  }

  function openMove(item) {
    const initial = { year: String(item.year), semester: String(item.semester) }
    setMoveForm(initial)
    setMoveError('')
    setMoveFieldErrors({})
    setMoveDrawer({ item, initial })
  }

  const closeMoveDrawer = () => {
    setMoveDrawer(null)
    setMoveError('')
    setMoveFieldErrors({})
  }

  const moveDirty =
    moveDrawer !== null &&
    (moveForm.year !== moveDrawer.initial.year || moveForm.semester !== moveDrawer.initial.semester)

  async function handleMove(e) {
    e.preventDefault()
    if (busy || !moveDrawer) return
    setMoveError('')
    setMoveFieldErrors({})
    setBusy(true)
    const res = await apiFetch(
      '/api/curricula/' + selectedCourse + '/items/' + moveDrawer.item.subjectCode,
      {
        method: 'PATCH',
        body: JSON.stringify({
          year: Number(moveForm.year),
          semester: Number(moveForm.semester),
        }),
      }
    )
    setBusy(false)
    if (res.error) {
      if (['year', 'semester'].includes(res.field)) {
        setMoveFieldErrors({ [res.field]: res.error })
      } else {
        setMoveError(res.error)
      }
      return
    }
    toast.success(moveDrawer.item.subjectCode + ' moved.')
    closeMoveDrawer()
    loadCurriculum(selectedCourse)
  }

  async function handleRemove(item) {
    setBusy(true)
    const res = await apiFetch(
      '/api/curricula/' + selectedCourse + '/items/' + item.subjectCode,
      { method: 'DELETE' }
    )
    setBusy(false)
    if (res.error) toast.error(res.error)
    else toast.success(item.subjectCode + ' removed from ' + selectedCourse + '.')
    loadCurriculum(selectedCourse)
  }

  async function handleLookup(e) {
    e.preventDefault()
    setLookupError('')
    setLookupFieldError('')
    setLookupResult(null)
    let code
    try {
      code = readSubjectCode(lookupCode)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      setLookupFieldError(error.message)
      return
    }
    const res = await apiFetch('/api/curricula/subject-lookup?code=' + encodeURIComponent(code))
    if (res.error && res.field === 'code') setLookupFieldError(res.error)
    else if (res.error) setLookupError(res.error)
    else setLookupResult(res)
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const pageField =
    'w-full rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const link = 'text-ios-blue hover:underline disabled:opacity-50'

  return (
    <div>
      <div>
        <h2 className="text-xl font-semibold">Curriculum &amp; checklists</h2>
        <p className="mt-1 text-sm text-muted">
          Organize subjects by year and semester per course while keeping direct subject lookup ready for checklist and irregular-student flows.
        </p>
      </div>

      {loadingBase ? (
        <p className="mt-4 text-sm text-muted">Loading...</p>
      ) : loadError ? (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button
            type="button"
            onClick={loadBase}
            disabled={busy || loadingBase}
            className="font-medium text-ios-blue hover:underline disabled:opacity-50"
          >
            Try again
          </button>
        </p>
      ) : programs.length === 0 ? (
        <p className="mt-4 text-sm text-muted">Add a course in the Courses tab first.</p>
      ) : (
        <>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className={label}>
              Course
              <select
                className={pageField}
                value={selectedCourse}
                onChange={(e) => setSelectedCourse(e.target.value)}
                disabled={busy}
                aria-label="Choose a course for its curriculum"
                required
              >
                <option value="">Choose a course</option>
                {programs.map((p) => (
                  <option key={p.code} value={p.code}>
                    {p.code} — {p.name} ({p.years} yrs)
                  </option>
                ))}
              </select>
            </label>

            <form onSubmit={handleLookup} className={label}>
              <span>Direct subject lookup (any course / term)</span>
              <div className="flex gap-2">
                <input
                  className={pageField + ' flex-1 uppercase' + (lookupFieldError ? ' border-red-500' : '')}
                  placeholder="e.g. IT101"
                  minLength={2}
                  maxLength={15}
                  value={lookupCode}
                  onChange={(e) => {
                    setLookupCode(cleanCode(e.target.value))
                    setLookupFieldError('')
                    setLookupError('')
                  }}
                  disabled={busy}
                  aria-invalid={Boolean(lookupFieldError)}
                  aria-describedby={lookupFieldError ? 'curriculum-lookup-code-error' : undefined}
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium hover:bg-surface disabled:opacity-50"
                >
                  Find
                </button>
              </div>
              {lookupFieldError && (
                <span id="curriculum-lookup-code-error" role="alert" className="text-sm font-normal text-red-600">
                  {lookupFieldError}
                </span>
              )}
            </form>
          </div>

          {!selectedCourse && (
            <p role="status" className="mt-4 rounded-card border border-line bg-white p-4 text-sm text-muted">
              Choose a course to load or edit its curriculum.
            </p>
          )}

          {lookupError && (
            <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3.5 py-2 text-sm text-red-700">
              {lookupError}
            </p>
          )}

          {lookupResult && (
            <div className="mt-3 rounded-card border border-line bg-white p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold">{lookupResult.subject.code}</span> — {lookupResult.subject.title}{' '}
                  <span className="text-muted">({lookupResult.subject.units} units)</span>
                </div>
                <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                  Passing grade: 3.00 (1.00–5.00 scale)
                </span>
              </div>
              <p className="mt-2 text-xs text-muted">
                Prerequisites:{' '}
                {lookupResult.subject.prerequisites?.length
                  ? lookupResult.subject.prerequisites
                      .map((p) => p.code + ' (min ' + fmtGrade(p.minGrade) + ')')
                      .join(', ')
                  : 'None'}
              </p>
              <p className="mt-1 text-xs text-muted">
                Curriculum placements:{' '}
                {lookupResult.placements.length
                  ? lookupResult.placements
                      .map((pl) => pl.courseCode + ' — Year ' + pl.year + ', ' + semesterLabel[pl.semester])
                      .join(' · ')
                  : 'Not assigned to any course curriculum yet (accessible directly for checklist/irregular handling).'}
              </p>
            </div>
          )}

          {selectedCourse && (
            <>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-white p-4">
            <div>
              <p className="text-sm font-semibold">Add subject to {selectedCourse} curriculum</p>
              {curriculum && (
                <p className="mt-1 text-xs text-muted">
                  {curriculum.items.length} subjects · {curriculum.totalCurriculumUnits} total units · Checklist ready
                </p>
              )}
              {!loadingCurr && !curriculumLoadError && availableSubjects.length === 0 && (
                <p className="mt-1 text-xs text-muted">No available active subjects left to add.</p>
              )}
            </div>
            <button
              type="button"
              onClick={openAddDrawer}
              disabled={busy || loadingCurr || Boolean(curriculumLoadError) || availableSubjects.length === 0}
              className="rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
            >
              Add subject
            </button>
          </div>

          {loadingCurr ? (
            <p className="mt-6 text-sm text-muted">Loading curriculum...</p>
          ) : curriculumLoadError ? (
            <p role="alert" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">
              {curriculumLoadError}{' '}
              <button
                type="button"
                onClick={() => loadCurriculum(selectedCourse)}
                className="font-medium text-ios-blue hover:underline"
              >
                Try again
              </button>
            </p>
          ) : !curriculum || curriculum.items.length === 0 ? (
            <div className="mt-6 rounded-card border border-line bg-white p-6 text-sm text-muted">
              No subjects added to {selectedCourse} yet. Add subjects above to build its year-by-year curriculum and checklist template.
            </div>
          ) : (
            <div className="mt-6 space-y-5">
              {curriculum.grouped
                .filter((g) => g.subjects.length > 0)
                .map((group) => (
                  <div
                    key={group.year + '-' + group.semester}
                    className="overflow-x-auto rounded-card border border-line bg-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
                      <h3 className="text-sm font-semibold">
                        Year {group.year} — {semesterLabel[group.semester]}
                      </h3>
                      <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                        {group.subjects.length} {group.subjects.length === 1 ? 'subject' : 'subjects'} ·{' '}
                        {group.totalUnits} units
                      </span>
                    </div>

                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="px-4 py-2.5 font-medium">Code</th>
                          <th className="font-medium">Subject</th>
                          <th className="font-medium">Units</th>
                          <th className="font-medium">Prerequisites</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.subjects.map((item) => (
                          <tr key={item.subjectCode} className="border-b border-line last:border-0">
                            <td className="px-4 py-3 font-semibold">{item.subjectCode}</td>
                            <td>{item.title}</td>
                            <td>{item.units}</td>
                            <td className="text-xs text-muted">
                              {item.prerequisites?.length
                                ? item.prerequisites
                                    .map((p) => p.code + ' (min ' + fmtGrade(p.minGrade) + ')')
                                    .join(', ')
                                : '-'}
                            </td>
                            <td className="space-x-4 whitespace-nowrap px-4 text-right">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openMove(item)}
                                className={link}
                              >
                                Move slot
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setRemoveItem(item)}
                                className="text-red-600 hover:underline disabled:opacity-50"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
            </div>
          )}
            </>
          )}
        </>
      )}

      {addDrawer && (
        <Drawer
          title={'Add subject to ' + selectedCourse}
          description="Place an active catalog subject in this course's curriculum and checklist."
          dirty={addDirty}
          busy={busy}
          onClose={closeAddDrawer}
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
                form="add-curriculum-form"
                disabled={busy || availableSubjects.length === 0}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Add to curriculum'}
              </button>
            </>
          )}
        >
          <form id="add-curriculum-form" onSubmit={handleAdd} className="space-y-4">
            <p className="text-sm text-muted">
              Choose a subject and its recommended year and semester for {selectedCourse}.
            </p>
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}

            <label className={label}>
              Subject
              <select
                className={field + (fieldErrors.subjectCode ? ' border border-red-500' : '')}
                value={subjectCode}
                onChange={(e) => {
                  setSubjectCode(e.target.value)
                  setFieldErrors((current) => ({ ...current, subjectCode: '' }))
                  setFormError('')
                }}
                disabled={busy || availableSubjects.length === 0}
                aria-invalid={Boolean(fieldErrors.subjectCode)}
                aria-describedby={fieldErrors.subjectCode ? 'curriculum-subject-error' : undefined}
              >
                <option value="">
                  {availableSubjects.length === 0
                    ? 'No available active subjects left to add'
                    : 'Choose an active subject'}
                </option>
                {availableSubjects.map((subject) => (
                  <option key={subject.code} value={subject.code}>
                    {subject.code} — {subject.title} ({subject.units}u)
                  </option>
                ))}
              </select>
              {fieldErrors.subjectCode && (
                <span id="curriculum-subject-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.subjectCode}
                </span>
              )}
            </label>

            <label className={label}>
              Year level
              <select
                className={field + (fieldErrors.year ? ' border border-red-500' : '')}
                value={year}
                onChange={(e) => {
                  setYear(e.target.value)
                  setFieldErrors((current) => ({ ...current, year: '' }))
                  setFormError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.year)}
                aria-describedby={fieldErrors.year ? 'curriculum-year-error' : undefined}
              >
                {Array.from({ length: maxYears }, (_, yearIndex) => yearIndex + 1).map(
                  (yearLevel) => (
                    <option key={yearLevel} value={yearLevel}>
                      Year {yearLevel}
                    </option>
                  )
                )}
              </select>
              {fieldErrors.year && (
                <span id="curriculum-year-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.year}
                </span>
              )}
            </label>

            <label className={label}>
              Semester
              <select
                className={field + (fieldErrors.semester ? ' border border-red-500' : '')}
                value={semester}
                onChange={(e) => {
                  setSemester(e.target.value)
                  setFieldErrors((current) => ({ ...current, semester: '' }))
                  setFormError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.semester)}
                aria-describedby={fieldErrors.semester ? 'curriculum-semester-error' : undefined}
              >
                <option value="1">1st semester</option>
                <option value="2">2nd semester</option>
                <option value="3">Summer</option>
              </select>
              {fieldErrors.semester && (
                <span id="curriculum-semester-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.semester}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

      {moveDrawer && (
        <Drawer
          title={'Move ' + moveDrawer.item.subjectCode}
          description="Update the year and semester where this subject appears in the selected course."
          dirty={moveDirty}
          busy={busy}
          onClose={closeMoveDrawer}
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
                form="move-slot-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save slot'}
              </button>
            </>
          )}
        >
          <form id="move-slot-form" onSubmit={handleMove} className="space-y-4">
            <p className="text-sm text-muted">
              Change where <span className="font-semibold text-ink">{moveDrawer.item.subjectCode}</span> appears in{' '}
              {selectedCourse}.
            </p>
            {moveError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {moveError}
              </p>
            )}
            <label className={label}>
              Year level
              <select
                className={field + (moveFieldErrors.year ? ' border border-red-500' : '')}
                value={moveForm.year}
                onChange={(e) => {
                  setMoveForm({ ...moveForm, year: e.target.value })
                  setMoveFieldErrors((current) => ({ ...current, year: '' }))
                  setMoveError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(moveFieldErrors.year)}
                aria-describedby={moveFieldErrors.year ? 'move-year-error' : undefined}
              >
                {Array.from({ length: maxYears }, (_, i) => i + 1).map((y) => (
                  <option key={y} value={y}>
                    Year {y}
                  </option>
                ))}
              </select>
              {moveFieldErrors.year && (
                <span id="move-year-error" role="alert" className="text-sm font-normal text-red-600">
                  {moveFieldErrors.year}
                </span>
              )}
            </label>
            <label className={label}>
              Semester
              <select
                className={field + (moveFieldErrors.semester ? ' border border-red-500' : '')}
                value={moveForm.semester}
                onChange={(e) => {
                  setMoveForm({ ...moveForm, semester: e.target.value })
                  setMoveFieldErrors((current) => ({ ...current, semester: '' }))
                  setMoveError('')
                }}
                disabled={busy}
                aria-invalid={Boolean(moveFieldErrors.semester)}
                aria-describedby={moveFieldErrors.semester ? 'move-semester-error' : undefined}
              >
                <option value="1">1st semester</option>
                <option value="2">2nd semester</option>
                <option value="3">Summer</option>
              </select>
              {moveFieldErrors.semester && (
                <span id="move-semester-error" role="alert" className="text-sm font-normal text-red-600">
                  {moveFieldErrors.semester}
                </span>
              )}
            </label>
          </form>
        </Drawer>
      )}

      {removeItem && (
        <ConfirmDialog
          title={'Remove ' + removeItem.subjectCode + '?'}
          message={
            'Remove ' +
            removeItem.subjectCode +
            ' from ' +
            selectedCourse +
            "'s curriculum? The subject stays in the Subjects catalog."
          }
          confirmLabel="Remove"
          danger
          requireText={removeItem.subjectCode}
          onConfirm={() => {
            const target = removeItem
            setRemoveItem(null)
            handleRemove(target)
          }}
          onCancel={() => setRemoveItem(null)}
        />
      )}
    </div>
  )
}
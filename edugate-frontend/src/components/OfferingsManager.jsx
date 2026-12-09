import { useCallback, useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'
import shared, {
  filterAndGroupOfferings,
  normalizeOfferingBatchCode,
  normalizeScheduleDay,
  readScheduleSlots,
  SCHEDULE_DAYS,
} from 'edugate-shared'
import { normalizeStatus } from '../lib/status'
import { formatInstructorName } from '../utils/displayLabels'
import { readSessionValue, writeSessionValue } from '../utils/safeSessionState'

const {
  cleanCode,
  MESSAGES,
  HttpError,
  readInstructor,
  readMaxSlots,
  readSection,
  readSubjectCode,
} = shared
const semesterText = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const MAX_PERIOD_KEY_LENGTH = 12
const PERIOD_KEY_PATTERN = /^\d{4}-\d{4}-S[123]$/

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
  instructorUid: '',
  instructorMode: 'none',
  scheduleSlots: [],
  maxSlots: '40',
}

function facultyDisplayName(facultyMember) {
  return [facultyMember.firstName, facultyMember.lastName].filter(Boolean).join(' ') || 'Name unavailable'
}

function normalizedName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
}

function roomOptionLabel(room) {
  const roomContext = [
    room.floor ? 'Floor ' + room.floor : '',
    room.roomType,
  ].filter(Boolean)
  return roomContext.length > 0
    ? room.roomCode + ' · ' + roomContext.join(' · ')
    : room.roomCode
}

export default function OfferingsManager() {
  const toast = useToast()
  const [restoredPeriodKey] = useState(() =>
    readSessionValue(
      'edugate_admin_offerings_period_v1',
      '',
      (value) => typeof value === 'string' && value.length <= MAX_PERIOD_KEY_LENGTH
    )
  )
  const [periods, setPeriods] = useState([])
  const [selectedPeriodKey, setSelectedPeriodKeyState] = useState(restoredPeriodKey)
  const [subjects, setSubjects] = useState([])
  const [programs, setPrograms] = useState([])
  const [facultyMembers, setFacultyMembers] = useState([])
  const [rooms, setRooms] = useState([])
  const [curriculumPlacements, setCurriculumPlacements] = useState([])
  const [selectedCourseCode, setSelectedCourseCode] = useState('ALL')
  const [curriculumCourse, setCurriculumCourse] = useState('')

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
  const [scheduleSlotsEdited, setScheduleSlotsEdited] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const offeringDetailsLocked = Boolean(
    drawer?.editing && Number(drawer.editing.enrolledCount || 0) > 0
  )

  function setSelectedPeriodKey(periodKey) {
    setSelectedPeriodKeyState(periodKey)
    writeSessionValue('edugate_admin_offerings_period_v1', periodKey)
  }

  const loadBase = useCallback(async () => {
    setLoadingBase(true)
    setBaseReady(false)
    setLoadError('')
    try {
      const [periodData, subjectData, programData, curriculumData, facultyData, roomData] = await Promise.all([
        apiFetch('/api/academic-periods'),
        apiFetch('/api/subjects'),
        apiFetch('/api/programs'),
        apiFetch('/api/curricula'),
        apiFetch('/api/faculty'),
        apiFetch('/api/rooms'),
      ])

      if (!Array.isArray(subjectData)) {
        setLoadError(subjectData?.error || 'Could not load subjects for offerings')
        return
      }
      if (!Array.isArray(programData)) {
        setLoadError(programData?.error || 'Could not load courses for offerings')
        return
      }
      if (!Array.isArray(curriculumData)) {
        setLoadError(curriculumData?.error || 'Could not load course curricula')
        return
      }
      if (!Array.isArray(facultyData)) {
        setLoadError(facultyData?.error || 'Could not load School Personnel for offerings')
        return
      }
      if (
        facultyData.some(
          (facultyMember) =>
            !facultyMember ||
            typeof facultyMember.uid !== 'string' ||
            !facultyMember.uid.trim()
        )
      ) {
        setLoadError(
          'A School Personnel account has incomplete details. Refresh the page or contact support.'
        )
        return
      }
      if (!Array.isArray(roomData)) {
        setLoadError(roomData?.error || 'Could not load rooms for offerings')
        return
      }

      const list = Array.isArray(periodData)
        ? periodData
        : Array.isArray(periodData?.periods)
          ? periodData.periods
          : null
      if (!list) {
        setLoadError(periodData?.error || 'Could not load academic periods')
        return
      }

      const placements = curriculumData.map((placement) => ({
        ...placement,
        year: Number(placement.year),
        semester: Number(placement.semester),
      }))
      setSubjects(
        subjectData.map((subject) => ({ ...subject, status: normalizeStatus(subject.status) }))
      )
      setPrograms(
        programData.map((program) => ({ ...program, status: normalizeStatus(program.status) }))
      )
      setFacultyMembers(
        facultyData.map((facultyMember) => ({
          ...facultyMember,
          status: normalizeStatus(facultyMember.status),
        }))
      )
      setRooms(roomData)
      setCurriculumPlacements(placements)
      setPeriods(list)
      const restoredPeriod = list.find(
        (period, index) => periodKeyOf(period, index) === restoredPeriodKey
      )
      const current =
        restoredPeriod ||
        list.find((period) => String(period.status || '').toUpperCase() === 'CURRENT') ||
        list[0]
      if (current) {
        const key = periodKeyOf(current, list.indexOf(current))
        setSelectedPeriodKeyState(key)
        writeSessionValue('edugate_admin_offerings_period_v1', key)
      }
      setBaseReady(true)
    } catch (error) {
      console.error('Could not load offering setup data:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingBase(false)
    }
  }, [restoredPeriodKey])

  const loadOfferings = useCallback(async (periodKey = selectedPeriodKey) => {
    setLoadingList(true)
    try {
      const query = periodKey ? '?periodKey=' + encodeURIComponent(periodKey) : ''
      const data = await apiFetch('/api/offerings' + query)
      if (Array.isArray(data)) {
        setOfferings(data)
        setLoadError('')
      } else {
        setLoadError(data?.error || 'Could not load subject offerings')
      }
    } catch (error) {
      console.error('Could not load subject offerings:', error)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoadingList(false)
    }
  }, [selectedPeriodKey])

  useEffect(() => {
    async function initializeOfferingData() {
      await loadBase()
    }
    initializeOfferingData()
  }, [loadBase])

  useEffect(() => {
    async function loadSelectedPeriodOfferings() {
      if (!loadingBase && baseReady) {
        await loadOfferings(selectedPeriodKey)
      }
    }
    loadSelectedPeriodOfferings()
  }, [selectedPeriodKey, loadingBase, baseReady, loadOfferings])

  const activePeriod = periods.find((p, i) => periodKeyOf(p, i) === selectedPeriodKey)
  const activePeriodLabel = activePeriod ? periodLabelOf(activePeriod) : selectedPeriodKey || 'Current period'
  const activeSubjects = useMemo(
    () => subjects.filter((subject) => subject.status !== 'INACTIVE'),
    [subjects]
  )
  const activeFacultyMembers = useMemo(
    () => facultyMembers.filter((facultyMember) => facultyMember.status === 'ACTIVE'),
    [facultyMembers]
  )
  const curriculumItems = useMemo(
    () =>
      curriculumCourse
        ? curriculumPlacements.filter((placement) => placement.courseCode === curriculumCourse)
        : [],
    [curriculumCourse, curriculumPlacements]
  )

  const subjectOptions = useMemo(
    () =>
      curriculumCourse
        ? curriculumItems
            .map((placement) => {
              const subject = subjects.find((subjectRecord) => subjectRecord.code === placement.subjectCode)
              if (!subject || subject.status === 'INACTIVE') return null
              return {
                ...subject,
                hint: `Year ${placement.year}, ${semesterText[placement.semester] || placement.semester}`,
              }
            })
            .filter(Boolean)
        : activeSubjects.map((subject) => ({ ...subject, hint: '' })),
    [curriculumCourse, curriculumItems, subjects, activeSubjects]
  )

  function openDrawer(offering) {
    if (busy) return
    const storedInstructor = String(offering?.instructor || '').trim()
    const readableInstructor = formatInstructorName(storedInstructor)
    const selectedFaculty = offering
      ? activeFacultyMembers.find(
          (facultyMember) => facultyMember.uid === offering.instructorUid
        ) ||
        activeFacultyMembers.find(
          (facultyMember) =>
            (readableInstructor &&
              normalizedName(facultyDisplayName(facultyMember)) === normalizedName(readableInstructor)) ||
            (storedInstructor &&
              String(facultyMember.email || '').trim().toLowerCase() === storedInstructor.toLowerCase())
        )
      : null
    const initial = offering
      ? {
          subjectCode: offering.subjectCode,
          section: normalizeOfferingBatchCode(offering),
          instructor: selectedFaculty
            ? facultyDisplayName(selectedFaculty)
            : readableInstructor,
          instructorUid: selectedFaculty?.uid || '',
          instructorMode: selectedFaculty ? 'faculty' : readableInstructor ? 'other' : 'none',
          scheduleSlots: Array.isArray(offering.scheduleSlots)
            ? offering.scheduleSlots
                .filter((slot) => slot && typeof slot === 'object')
                .map((slot) => ({
                  day: normalizeScheduleDay(slot.day),
                  startTime: String(slot.startTime || ''),
                  endTime: String(slot.endTime || ''),
                  room: String(slot.room || ''),
                }))
            : [],
          maxSlots: String(offering.maxSlots ?? 40),
        }
      : { ...emptyForm, scheduleSlots: [] }
    setForm(initial)
    setFormError('')
    setFieldErrors({})
    setScheduleSlotsEdited(false)
    setDrawer({ editing: offering, initial })
  }

  const closeDrawer = () => setDrawer(null)

  const dirty =
    drawer !== null &&
    (form.subjectCode !== drawer.initial.subjectCode ||
      form.section !== drawer.initial.section ||
      form.instructor !== drawer.initial.instructor ||
      form.instructorUid !== drawer.initial.instructorUid ||
      form.instructorMode !== drawer.initial.instructorMode ||
      JSON.stringify(form.scheduleSlots) !== JSON.stringify(drawer.initial.scheduleSlots) ||
      scheduleSlotsEdited ||
      form.maxSlots !== drawer.initial.maxSlots)

  const set = (key) => (e) => {
    const val = key === 'section' ? cleanCode(e.target.value) : e.target.value
    setForm({ ...form, [key]: val })
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setFormError('')
  }

  function updateScheduleSlot(slotIndex, fieldName, value) {
    setForm((current) => ({
      ...current,
      scheduleSlots: current.scheduleSlots.map((slot, currentIndex) =>
        currentIndex === slotIndex ? { ...slot, [fieldName]: value } : slot
      ),
    }))
    setScheduleSlotsEdited(true)
    setFieldErrors((current) => ({ ...current, scheduleSlots: '' }))
    setFormError('')
  }

  function addScheduleSlot() {
    setForm((current) => ({
      ...current,
      scheduleSlots: [
        ...current.scheduleSlots,
        { day: 'Monday', startTime: '', endTime: '', room: '' },
      ],
    }))
    setScheduleSlotsEdited(true)
    setFieldErrors((current) => ({ ...current, scheduleSlots: '' }))
    setFormError('')
  }

  function removeScheduleSlot(slotIndex) {
    setForm((current) => ({
      ...current,
      scheduleSlots: current.scheduleSlots.filter((_, currentIndex) => currentIndex !== slotIndex),
    }))
    setScheduleSlotsEdited(true)
    setFieldErrors((current) => ({ ...current, scheduleSlots: '' }))
    setFormError('')
  }

  function selectInstructor(value) {
    if (value === 'other') {
      setForm((current) => ({
        ...current,
        instructor: current.instructorMode === 'faculty' ? '' : current.instructor,
        instructorUid: '',
        instructorMode: 'other',
      }))
    } else if (!value) {
      setForm((current) => ({
        ...current,
        instructor: '',
        instructorUid: '',
        instructorMode: 'none',
      }))
    } else {
      const selectedFaculty = activeFacultyMembers.find(
        (facultyMember) => facultyMember.uid === value
      )
      if (!selectedFaculty) return
      setForm((current) => ({
        ...current,
        instructor: facultyDisplayName(selectedFaculty),
        instructorUid: selectedFaculty.uid,
        instructorMode: 'faculty',
      }))
    }
    setFieldErrors((current) => ({ ...current, instructor: '' }))
    setFormError('')
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setFormError('')

    const editing = drawer.editing
    if (!editing && !PERIOD_KEY_PATTERN.test(selectedPeriodKey)) {
      setFormError('Choose a valid academic period key, such as 2026-2027-S1.')
      return
    }

    const validationErrors = {}
    try {
      readSection(form.section)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      validationErrors.section = error.message
    }
    try {
      readMaxSlots(form.maxSlots)
      if (editing && Number(form.maxSlots) < Number(editing.enrolledCount || 0)) {
        validationErrors.maxSlots =
          `Max slots cannot be lower than currently enrolled students (${editing.enrolledCount}).`
      }
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      validationErrors.maxSlots = error.message
    }
    if (!editing) {
      try {
        readSubjectCode(form.subjectCode)
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
        validationErrors.subjectCode = error.message
      }
    }
    setFieldErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) return

    let scheduleSlots
    try {
      scheduleSlots = readScheduleSlots(form.scheduleSlots, { required: true })
    } catch (error) {
      setFieldErrors((current) => ({ ...current, scheduleSlots: error.message }))
      return
    }

    if (
      !form.instructor.trim() ||
      form.instructorMode === 'none' ||
      (form.instructorMode === 'faculty' && !form.instructorUid)
    ) {
      setFieldErrors((current) => ({
        ...current,
        instructor: MESSAGES.instructorRequired,
      }))
      return
    }
    try {
      readInstructor(form.instructor)
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      setFieldErrors((current) => ({ ...current, instructor: error.message }))
      return
    }

    const instructorSelection = {
      instructor: form.instructorMode === 'none' ? '' : form.instructor,
      instructorUid: form.instructorMode === 'faculty' ? form.instructorUid : '',
    }
    const body = {
      ...(editing
        ? {}
        : {
            periodKey: selectedPeriodKey,
            periodLabel: activePeriodLabel,
            subjectCode: form.subjectCode,
          }),
      section: form.section,
      ...instructorSelection,
      batchCode: form.section,
      sectionCode: form.section,
      maxSlots: Number(form.maxSlots),
      scheduleSlots,
    }

    setBusy(true)
    const url = editing ? '/api/offerings/' + encodeURIComponent(editing.id) : '/api/offerings'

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
    if (busy) return
    setBusy(true)
    const res = await apiFetch('/api/offerings/' + encodeURIComponent(offering.id), {
      method: 'DELETE',
    })
    setBusy(false)
    if (res.error) toast.error(res.error)
    else toast.success(`${offering.subjectCode} (${offering.section}) removed.`)
    loadOfferings(selectedPeriodKey)
  }

  const { filteredOfferings } = useMemo(
    () =>
      filterAndGroupOfferings(offerings, programs, curriculumPlacements, {
        search,
        selectedCourseCode,
      }),
    [offerings, programs, curriculumPlacements, search, selectedCourseCode]
  )
  const groupedSections = useMemo(() => {
    const groups = new Map()
    filteredOfferings.forEach((offering) => {
      const section = normalizeOfferingBatchCode(offering) || 'Unassigned'
      const key = section
      if (!groups.has(key)) {
        groups.set(key, { section, offerings: [], totalUnits: 0, unitsUnavailable: [] })
      }
      const group = groups.get(key)
      group.offerings.push(offering)
      if (offering.unitsAvailable === false) {
        group.unitsUnavailable.push(offering.subjectCode)
      } else {
        group.totalUnits += Number(offering.units) || 0
      }
    })
    return [...groups.values()].sort((left, right) => left.section.localeCompare(right.section))
  }, [filteredOfferings])

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key, hasError = Boolean(fieldErrors[key])) =>
    field + (hasError ? ' border border-red-500 focus:ring-red-500' : '')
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
  const instructorChoice =
    form.instructorMode === 'faculty'
      ? form.instructorUid
      : form.instructorMode === 'other'
        ? 'other'
        : ''

  function renderOfferingTable(groupOfferings) {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-2.5 font-medium">Subject</th>
              <th className="font-medium">Section / Batch</th>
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
                    <span className="text-xs text-muted">
                      {offering.unitsAvailable === false ? '(units unavailable)' : `(${offering.units}u)`}
                    </span>
                  </td>
                  <td className="font-medium">{normalizeOfferingBatchCode(offering) || '—'}</td>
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
                  <td>{formatInstructorName(offering.instructor) || '-'}</td>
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Subject offerings</h2>
          <p className="mt-1 text-sm text-muted">
            Class sections opened for a specific academic period so regular and irregular students can enroll.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openDrawer(null)}
          disabled={busy || loadingBase || activeSubjects.length === 0}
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
            disabled={busy}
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
            disabled={busy}
            minLength={MAX_PERIOD_KEY_LENGTH}
            maxLength={MAX_PERIOD_KEY_LENGTH}
            placeholder="Period key (e.g. 2026-2027-S1)"
            aria-label="Academic period key"
            aria-invalid={Boolean(selectedPeriodKey && !PERIOD_KEY_PATTERN.test(selectedPeriodKey))}
            aria-describedby={
              selectedPeriodKey && !PERIOD_KEY_PATTERN.test(selectedPeriodKey)
                ? 'period-key-format-error'
                : undefined
            }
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
          maxLength={120}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {periods.length === 0 &&
        selectedPeriodKey &&
        !PERIOD_KEY_PATTERN.test(selectedPeriodKey) && (
          <p id="period-key-format-error" role="status" className="mt-2 text-sm text-red-700">
            Enter a 12-character period key such as 2026-2027-S1.
          </p>
        )}

      <p className="mt-2 text-sm text-muted">
        Showing {filteredOfferings.length} of {offerings.length} offerings for {activePeriodLabel}
      </p>

      {!loadingBase &&
        !loadingList &&
        offerings.some((offering) => offering.legacyScheduleNeedsReview) && (
          <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Some legacy offerings have only plain-text schedules. Conflict checks cannot reliably compare them
            until each legacy offering is edited to add structured schedule slots.
          </p>
        )}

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
            disabled={busy || loadingBase || loadingList}
            className="font-medium text-ios-blue hover:underline disabled:opacity-50"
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
          {groupedSections.map((sectionGroup) => (
            <section
              key={sectionGroup.section}
              className="rounded-card border border-line bg-white p-4"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-semibold">Section / Batch: {sectionGroup.section}</h3>
                <span className="text-sm text-muted">
                  {sectionGroup.offerings.length} {sectionGroup.offerings.length === 1 ? 'subject' : 'subjects'}
                  {' · '}
                  {sectionGroup.unitsUnavailable.length > 0
                    ? `unit total unavailable (${sectionGroup.unitsUnavailable.length} catalog values missing)`
                    : `${sectionGroup.totalUnits} total units`}
                </span>
              </div>
              <div className="mt-4">{renderOfferingTable(sectionGroup.offerings)}</div>
            </section>
          ))}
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
          <form id="offering-form" noValidate onSubmit={handleSubmit} className="space-y-4">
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
                        disabled={busy}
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
                    disabled={busy}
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

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <label className={label}>
                    Section / Batch code
                    <input
                      className={fieldClass('section')}
                      placeholder="e.g. BSIT-101"
                      value={form.section}
                      onChange={set('section')}
                      minLength={1}
                      maxLength={20}
                      disabled={busy}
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
                      step="1"
                      value={form.maxSlots}
                      onChange={set('maxSlots')}
                      disabled={busy}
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
                  Section / Batch code
                  <input
                    className={fieldClass('section')}
                    placeholder="e.g. BSIT-101"
                    value={form.section}
                    onChange={set('section')}
                    minLength={1}
                    maxLength={20}
                    disabled={busy || offeringDetailsLocked}
                    aria-invalid={Boolean(fieldErrors.section)}
                    aria-describedby={fieldErrors.section ? 'offering-section-error' : undefined}
                    required
                  />
                  {fieldError('section')}
                </label>
                {offeringDetailsLocked && (
                  <p role="status" className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                    This offering has enrolled students. Its section, meeting times, and rooms are locked to preserve their saved enrollment details.
                  </p>
                )}
                <label className={label}>
                  Max slots
                  <input
                    className={fieldClass('maxSlots')}
                    type="number"
                    min={Math.max(1, drawer.editing.enrolledCount || 1)}
                    max="200"
                    step="1"
                    value={form.maxSlots}
                    onChange={set('maxSlots')}
                    disabled={busy}
                    aria-invalid={Boolean(fieldErrors.maxSlots)}
                    aria-describedby={fieldErrors.maxSlots ? 'offering-maxSlots-error' : undefined}
                    required
                  />
                  {fieldError('maxSlots')}
                </label>
              </>
            )}

            <label className={label}>
              Instructor
              <select
                className={fieldClass('instructor')}
                value={instructorChoice}
                onChange={(event) => selectInstructor(event.target.value)}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.instructor)}
                aria-describedby={fieldErrors.instructor ? 'offering-instructor-error' : undefined}
                aria-required="true"
              >
                <option value="" disabled>Choose an instructor</option>
                {activeFacultyMembers.map((facultyMember) => (
                  <option key={facultyMember.uid} value={facultyMember.uid}>
                    {facultyDisplayName(facultyMember)}
                  </option>
                ))}
                <option value="other">Other (enter name)</option>
              </select>
              {form.instructorMode === 'other' && (
                <input
                  className={fieldClass('instructor')}
                  placeholder="Enter instructor name"
                  value={form.instructor}
                  onChange={set('instructor')}
                  maxLength={100}
                  disabled={busy}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.instructor)}
                  aria-describedby={fieldErrors.instructor ? 'offering-instructor-error' : undefined}
                />
              )}
              {fieldError('instructor')}
            </label>

            <section className="space-y-3 rounded-xl border border-line p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">Schedule slots</h3>
                  <p className="mt-1 text-xs text-muted">
                    Add each meeting day and time. Every offering needs at least one slot with a room.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addScheduleSlot}
                  disabled={busy || offeringDetailsLocked}
                  className={link}
                >
                  Add slot
                </button>
              </div>

              {drawer.editing &&
                form.scheduleSlots.length === 0 &&
                (drawer.editing.schedule || drawer.editing.room) &&
                !scheduleSlotsEdited && (
                  <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                    Add a structured slot and choose a room before saving this legacy offering.
                  </p>
                )}

              {form.scheduleSlots.map((slot, slotIndex) => {
                const scheduleFieldsInvalid =
                  Boolean(fieldErrors.scheduleSlots) &&
                  fieldErrors.scheduleSlots !== MESSAGES.scheduleRoomRequired
                const roomIsInvalid =
                  scheduleFieldsInvalid ||
                  (fieldErrors.scheduleSlots === MESSAGES.scheduleRoomRequired &&
                    !String(slot.room || '').trim())
                return (
                  <div
                    key={slotIndex}
                    className="grid gap-3 rounded-lg bg-surface p-3 sm:grid-cols-2"
                  >
                    <label className={label}>
                      Day
                      <select
                        className={fieldClass('scheduleSlots', scheduleFieldsInvalid)}
                        value={slot.day}
                        onChange={(event) =>
                          updateScheduleSlot(slotIndex, 'day', event.target.value)
                        }
                        disabled={busy || offeringDetailsLocked}
                        aria-invalid={scheduleFieldsInvalid}
                        required
                      >
                        <option value="">Choose a day</option>
                        {SCHEDULE_DAYS.map((day) => (
                          <option key={day} value={day}>{day}</option>
                        ))}
                      </select>
                    </label>
                    <label className={label}>
                      Room
                      <select
                        className={fieldClass('scheduleSlots', roomIsInvalid)}
                        value={slot.room}
                        onChange={(event) =>
                          updateScheduleSlot(slotIndex, 'room', event.target.value)
                        }
                        disabled={busy || offeringDetailsLocked}
                        aria-invalid={roomIsInvalid}
                        aria-required="true"
                        aria-describedby={roomIsInvalid ? 'offering-scheduleSlots-error' : undefined}
                      >
                        <option value="">Choose a room</option>
                        {rooms.map((room) => (
                          <option key={room.id} value={room.roomCode}>
                            {roomOptionLabel(room)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={label}>
                      Starts
                      <input
                        className={fieldClass('scheduleSlots', scheduleFieldsInvalid)}
                        type="time"
                        min="07:00"
                        max="19:00"
                        value={slot.startTime}
                        onChange={(event) =>
                          updateScheduleSlot(slotIndex, 'startTime', event.target.value)
                        }
                        disabled={busy || offeringDetailsLocked}
                        aria-invalid={scheduleFieldsInvalid}
                        required
                      />
                    </label>
                    <label className={label}>
                      Ends
                      <input
                        className={fieldClass('scheduleSlots', scheduleFieldsInvalid)}
                        type="time"
                        min="07:00"
                        max="19:00"
                        value={slot.endTime}
                        onChange={(event) =>
                          updateScheduleSlot(slotIndex, 'endTime', event.target.value)
                        }
                        disabled={busy || offeringDetailsLocked}
                        aria-invalid={scheduleFieldsInvalid}
                        required
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => removeScheduleSlot(slotIndex)}
                      disabled={busy || offeringDetailsLocked}
                      className="justify-self-start text-sm text-red-600 hover:underline disabled:opacity-50 sm:col-span-2"
                    >
                      Remove slot
                    </button>
                  </div>
                )
              })}
              {fieldError('scheduleSlots')}
            </section>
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
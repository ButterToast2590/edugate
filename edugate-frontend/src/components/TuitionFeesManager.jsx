import { useEffect, useState } from 'react'
import shared, { readCurrencyAmount, readFeeName } from 'edugate-shared'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import { useToast } from './toastContext'

const SEMESTER_NAMES = { 1: '1st semester', 2: '2nd semester', 3: 'Summer' }
const MAX_FIXED_FEES = 30

function periodName(period) {
  return period.academicYear + ', ' + (SEMESTER_NAMES[period.semester] || 'Semester ' + period.semester)
}

function centsToInput(amountCents) {
  const wholePesos = Math.floor(amountCents / 100)
  const cents = String(amountCents % 100).padStart(2, '0')
  return wholePesos + '.' + cents
}

function formatCurrency(amountCents) {
  return 'PHP ' + (amountCents / 100).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function createFeeRow(name = '', amount = '') {
  return {
    rowId: Date.now() + '-' + Math.random().toString(36).slice(2),
    name,
    amount,
  }
}

function emptyForm(periods) {
  const currentPeriod = periods.find((period) => period.isCurrent)
  return {
    periodKey: currentPeriod?.id || periods[0]?.id || '',
    programCode: '',
    tuitionRate: '',
    fixedFees: [],
  }
}

async function fetchTuitionFeeData() {
  const [periodData, programData, scheduleData, paymentPlanData] = await Promise.all([
    apiFetch('/api/academic-periods'),
    apiFetch('/api/programs'),
    apiFetch('/api/tuition-fees'),
    apiFetch('/api/tuition-fees/payment-plan-percentages'),
  ])
  if (
    !Array.isArray(periodData) ||
    !Array.isArray(programData) ||
    !Array.isArray(scheduleData) ||
    !Number.isInteger(paymentPlanData?.LOW) ||
    !Number.isInteger(paymentPlanData?.HIGH) ||
    paymentPlanData?.FULL !== 100
  ) {
    const error =
      periodData?.error ||
      programData?.error ||
      scheduleData?.error ||
      paymentPlanData?.error
    throw new Error(error || shared.MESSAGES.misunderstood)
  }
  return {
    periods: periodData,
    programs: programData,
    schedules: scheduleData,
    paymentPlanPercentages: paymentPlanData,
  }
}

export default function TuitionFeesManager() {
  const toast = useToast()
  const [periods, setPeriods] = useState([])
  const [programs, setPrograms] = useState([])
  const [schedules, setSchedules] = useState([])
  const [paymentPlanPercentages, setPaymentPlanPercentages] = useState({ LOW: 30, HIGH: 50, FULL: 100 })
  const [percentageInputs, setPercentageInputs] = useState({ LOW: '30', HIGH: '50' })
  const [percentageError, setPercentageError] = useState('')
  const [savingPercentages, setSavingPercentages] = useState(false)
  const [periodFilter, setPeriodFilter] = useState('all')
  const [programFilter, setProgramFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editingSchedule, setEditingSchedule] = useState(null)
  const [form, setForm] = useState(emptyForm([]))
  const [initialForm, setInitialForm] = useState(emptyForm([]))
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(null)

  async function load() {
    try {
      const data = await fetchTuitionFeeData()
      setPeriods(data.periods)
      setPrograms(data.programs)
      setSchedules(data.schedules)
      setPaymentPlanPercentages(data.paymentPlanPercentages)
      setPercentageInputs({
        LOW: String(data.paymentPlanPercentages.LOW),
        HIGH: String(data.paymentPlanPercentages.HIGH),
      })
      setLoadError('')
    } catch (error) {
      console.error('Could not load Tuition & Fees:', error)
      setLoadError(error.message || shared.MESSAGES.misunderstood)
    } finally {
      setLoading(false)
    }
  }

  async function savePaymentPlanPercentages(event) {
    event.preventDefault()
    if (loading || savingPercentages || busy) return
    const low = Number(percentageInputs.LOW)
    const high = Number(percentageInputs.HIGH)
    if (
      !/^\d+$/.test(percentageInputs.LOW) ||
      !/^\d+$/.test(percentageInputs.HIGH) ||
      !Number.isInteger(low) ||
      !Number.isInteger(high) ||
      low < 1 ||
      low > 99 ||
      high < 1 ||
      high > 99 ||
      low >= high
    ) {
      setPercentageError('Enter whole-number percentages from 1 to 99, with Low below High.')
      return
    }

    setSavingPercentages(true)
    setPercentageError('')
    try {
      const result = await apiFetch('/api/tuition-fees/payment-plan-percentages', {
        method: 'PUT',
        body: JSON.stringify({ LOW: low, HIGH: high }),
      })
      if (result.error) {
        setPercentageError(result.error)
        return
      }
      setPaymentPlanPercentages(result)
      setPercentageInputs({ LOW: String(result.LOW), HIGH: String(result.HIGH) })
      toast.success('Payment plan percentages updated. Existing assigned assessments are unchanged.')
    } catch (error) {
      console.error('Could not update payment plan percentages:', error)
      setPercentageError(shared.MESSAGES.misunderstood)
    } finally {
      setSavingPercentages(false)
    }
  }

  useEffect(() => {
    let active = true
    fetchTuitionFeeData()
      .then((data) => {
        if (!active) return
        setPeriods(data.periods)
        setPrograms(data.programs)
        setSchedules(data.schedules)
        setPaymentPlanPercentages(data.paymentPlanPercentages)
        setPercentageInputs({
          LOW: String(data.paymentPlanPercentages.LOW),
          HIGH: String(data.paymentPlanPercentages.HIGH),
        })
        setLoadError('')
      })
      .catch((error) => {
        if (!active) return
        console.error('Could not load Tuition & Fees:', error)
        setLoadError(error.message || shared.MESSAGES.misunderstood)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  function openDrawer(schedule = null) {
    if (busy) return
    const nextForm = schedule
      ? {
          periodKey: schedule.periodKey,
          programCode: schedule.programCode,
          tuitionRate: centsToInput(schedule.tuitionRateCents),
          fixedFees: schedule.fixedFees.map((fee) => createFeeRow(fee.name, centsToInput(fee.amountCents))),
        }
      : emptyForm(periods)
    setEditingSchedule(schedule)
    setForm(nextForm)
    setInitialForm(nextForm)
    setFormError('')
    setFieldErrors({})
    setDrawerOpen(true)
  }

  function closeDrawer() {
    if (busy) return
    setDrawerOpen(false)
    setEditingSchedule(null)
    setFormError('')
    setFieldErrors({})
  }

  const dirty = drawerOpen && JSON.stringify(form) !== JSON.stringify(initialForm)

  function setFormField(fieldName, value) {
    setForm((current) => ({ ...current, [fieldName]: value }))
    setFieldErrors((current) => ({ ...current, [fieldName]: '' }))
    setFormError('')
  }

  function updateFeeRow(rowId, fieldName, value) {
    setForm((current) => ({
      ...current,
      fixedFees: current.fixedFees.map((fee) =>
        fee.rowId === rowId ? { ...fee, [fieldName]: value } : fee
      ),
    }))
    setFieldErrors((current) => ({ ...current, fixedFees: '' }))
    setFormError('')
  }

  function addFeeRow() {
    if (busy || form.fixedFees.length >= MAX_FIXED_FEES) return
    setForm((current) => ({ ...current, fixedFees: [...current.fixedFees, createFeeRow()] }))
    setFieldErrors((current) => ({ ...current, fixedFees: '' }))
  }

  function removeFeeRow(rowId) {
    if (busy) return
    setForm((current) => ({
      ...current,
      fixedFees: current.fixedFees.filter((fee) => fee.rowId !== rowId),
    }))
    setFieldErrors((current) => ({ ...current, fixedFees: '' }))
  }

  function buildPayload() {
    const nextErrors = {}
    if (!form.periodKey) nextErrors.periodKey = 'Choose an academic period.'
    if (!form.programCode) nextErrors.programCode = 'Choose a course.'

    try {
      readCurrencyAmount(form.tuitionRate, 'tuitionRate')
    } catch (error) {
      nextErrors.tuitionRate = error.message
    }

    const seenFeeNames = new Set()
    form.fixedFees.forEach((fee) => {
      try {
        const name = readFeeName(fee.name)
        const nameKey = name.toLocaleLowerCase()
        if (seenFeeNames.has(nameKey)) {
          nextErrors.fixedFees = 'Fixed fee names must be unique within a schedule.'
        }
        seenFeeNames.add(nameKey)
      } catch (error) {
        nextErrors['feeName-' + fee.rowId] = error.message
      }

      try {
        readCurrencyAmount(fee.amount, 'fixedFees')
      } catch (error) {
        nextErrors['feeAmount-' + fee.rowId] = error.message
      }
    })

    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return null

    return {
      tuitionRate: form.tuitionRate,
      fixedFees: form.fixedFees.map(({ name, amount }) => ({ name: name.trim(), amount })),
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    setFormError('')
    const payload = buildPayload()
    if (!payload) return

    setBusy(true)
    try {
      const result = await apiFetch(
        '/api/tuition-fees/' +
          encodeURIComponent(form.periodKey) +
          '/' +
          encodeURIComponent(form.programCode),
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        }
      )
      if (result.error) {
        if (['periodKey', 'programCode', 'tuitionRate', 'fixedFees'].includes(result.field)) {
          setFieldErrors((current) => ({ ...current, [result.field]: result.error }))
        } else {
          setFormError(result.error)
        }
        return
      }

      toast.success(editingSchedule ? 'Tuition fee schedule updated.' : 'Tuition fee schedule created.')
      setDrawerOpen(false)
      setEditingSchedule(null)
      setLoading(true)
      await load()
    } catch (error) {
      console.error('Could not save the tuition fee schedule:', error)
      setFormError(shared.MESSAGES.misunderstood)
    } finally {
      setBusy(false)
    }
  }

  async function deleteSchedule(schedule) {
    if (busy) return
    setConfirmDelete(null)
    setBusy(true)
    try {
      const result = await apiFetch(
        '/api/tuition-fees/' +
          encodeURIComponent(schedule.periodKey) +
          '/' +
          encodeURIComponent(schedule.programCode),
        { method: 'DELETE' }
      )
      if (result.error) {
        toast.error(result.error)
        return
      }

      toast.success('Tuition fee schedule deleted.')
      setLoading(true)
      await load()
    } catch (error) {
      console.error('Could not delete the tuition fee schedule:', error)
      toast.error(shared.MESSAGES.misunderstood)
    } finally {
      setBusy(false)
    }
  }

  const periodById = new Map(periods.map((period) => [period.id, period]))
  const programByCode = new Map(programs.map((program) => [program.code, program]))
  const visibleSchedules = schedules.filter(
    (schedule) =>
      (periodFilter === 'all' || schedule.periodKey === periodFilter) &&
      (programFilter === 'all' || schedule.programCode === programFilter)
  )
  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) =>
    field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const label = 'flex flex-col gap-1.5 text-sm font-medium'

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-ink">Tuition &amp; Fees</h2>
          <p className="mt-1 text-sm text-muted">
            Configure a per-unit tuition rate and fixed fee items for each course and academic period.
            This does not create student assessments or record payments.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openDrawer()}
          disabled={busy || periods.length === 0 || programs.length === 0}
          className="rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add fee schedule
        </button>
      </div>

      <section className="mt-5 rounded-[24px] border border-[#D8CBB4] bg-[#FCFBF8] p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold text-[#1F2A44]">Payment Plan Percentages</h3>
            <p className="mt-1 text-sm text-[#4D5870]">
              Set the down-payment share used for new assessments. Already-assigned student plans keep their saved percentages.
            </p>
          </div>
          <span className="rounded-full bg-[#F4EBD6] px-3 py-1 text-xs font-semibold text-[#1F2A44]">
            Full Plan · {paymentPlanPercentages.FULL}%
          </span>
        </div>
        <form onSubmit={savePaymentPlanPercentages} className="mt-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { id: 'LOW', label: 'Low Plan (%)' },
              { id: 'HIGH', label: 'High Plan (%)' },
            ].map((plan) => (
              <label key={plan.id} className="flex flex-col gap-1.5 text-sm font-medium text-[#1F2A44]">
                {plan.label}
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="99"
                  step="1"
                  required
                  value={percentageInputs[plan.id]}
                  disabled={loading || savingPercentages || busy}
                  aria-invalid={Boolean(percentageError)}
                  onChange={(event) => {
                    setPercentageInputs((current) => ({ ...current, [plan.id]: event.target.value }))
                    setPercentageError('')
                  }}
                  className="rounded-xl border border-[#D8CBB4] bg-white px-3.5 py-2.5 text-[#151D30] outline-none focus:border-[#C6A75E] focus:ring-2 focus:ring-[#C6A75E]/40 disabled:opacity-60"
                />
              </label>
            ))}
            <div className="flex flex-col gap-1.5 text-sm font-medium text-[#1F2A44]">
              Full Plan (%)
              <div className="rounded-xl border border-[#D8CBB4] bg-[#F7F2E9] px-3.5 py-2.5 text-[#4D5870]">
                {paymentPlanPercentages.FULL} · Fixed
              </div>
            </div>
          </div>
          {percentageError && (
            <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
              {percentageError}
            </p>
          )}
          <button
            type="submit"
            disabled={loading || savingPercentages || busy}
            className="mt-4 rounded-full bg-[#C6A75E] px-5 py-2.5 text-sm font-semibold text-[#1F2A44] transition hover:brightness-95 disabled:opacity-50"
          >
            {savingPercentages ? 'Saving...' : 'Save percentages'}
          </button>
        </form>
      </section>

      {loadError && (
        <div role="alert" className="mt-5 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {loadError}{' '}
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              load()
            }}
            disabled={loading}
            className="font-semibold underline disabled:opacity-50"
          >
            Try again
          </button>
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm font-medium text-ink">
          Academic period
          <select
            value={periodFilter}
            onChange={(event) => setPeriodFilter(event.target.value)}
            disabled={loading || busy}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:opacity-50"
          >
            <option value="all">All periods</option>
            {periods.map((period) => (
              <option key={period.id} value={period.id}>{periodName(period)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium text-ink">
          Course
          <select
            value={programFilter}
            onChange={(event) => setProgramFilter(event.target.value)}
            disabled={loading || busy}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:opacity-50"
          >
            <option value="all">All courses</option>
            {programs.map((program) => (
              <option key={program.code} value={program.code}>
                {program.code} · {program.name}{program.status === 'INACTIVE' ? ' (inactive)' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      {loading ? (
        <p className="mt-8 text-center text-sm text-muted">Loading fee schedules...</p>
      ) : visibleSchedules.length === 0 ? (
        <p className="mt-8 rounded-2xl border border-line bg-white p-8 text-center text-sm text-muted">
          {schedules.length === 0
            ? 'No tuition fee schedules have been configured yet.'
            : 'No fee schedules match these filters.'}
        </p>
      ) : (
        <div className="mt-5 overflow-x-auto rounded-2xl border border-line bg-white">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead className="bg-surface text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Academic period</th>
                <th className="px-4 py-3 font-semibold">Course</th>
                <th className="px-4 py-3 font-semibold">Tuition per unit</th>
                <th className="px-4 py-3 font-semibold">Fixed fees</th>
                <th className="px-4 py-3 font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {visibleSchedules.map((schedule) => {
                const program = programByCode.get(schedule.programCode)
                return (
                  <tr key={schedule.id} className="align-top text-ink">
                    <td className="px-4 py-3">
                      {periodById.has(schedule.periodKey)
                        ? periodName(periodById.get(schedule.periodKey))
                        : schedule.periodKey}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold">{schedule.programCode}</span>
                      {program?.name && <span className="mt-1 block text-xs text-muted">{program.name}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">{formatCurrency(schedule.tuitionRateCents)}</td>
                    <td className="px-4 py-3">
                      {schedule.fixedFees.length === 0 ? (
                        <span className="text-muted">None</span>
                      ) : (
                        <ul className="space-y-1">
                          {schedule.fixedFees.map((fee, index) => (
                            <li key={fee.name + '-' + index} className="flex justify-between gap-4">
                              <span>{fee.name}</span>
                              <span className="whitespace-nowrap text-muted">{formatCurrency(fee.amountCents)}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <button
                        type="button"
                        onClick={() => openDrawer(schedule)}
                        disabled={busy}
                        className="mr-3 text-ios-blue hover:underline disabled:opacity-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(schedule)}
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
      )}

      {drawerOpen && (
        <Drawer
          title={editingSchedule ? 'Edit tuition fee schedule' : 'Add tuition fee schedule'}
          dirty={dirty}
          busy={busy}
          wide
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
                form="tuition-fee-form"
                disabled={busy}
                className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Saving...' : 'Save fee schedule'}
              </button>
            </>
          )}
        >
          <form id="tuition-fee-form" onSubmit={handleSubmit} className="space-y-5">
            {formError && (
              <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
                {formError}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <label className={label}>
                Academic period
                <select
                  className={fieldClass('periodKey')}
                  value={form.periodKey}
                  onChange={(event) => setFormField('periodKey', event.target.value)}
                  disabled={Boolean(editingSchedule) || busy}
                  aria-invalid={Boolean(fieldErrors.periodKey)}
                  required
                >
                  <option value="">Choose a period</option>
                  {periods.map((period) => (
                    <option key={period.id} value={period.id}>{periodName(period)}</option>
                  ))}
                </select>
                {fieldErrors.periodKey && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.periodKey}</span>}
              </label>
              <label className={label}>
                Course
                <select
                  className={fieldClass('programCode')}
                  value={form.programCode}
                  onChange={(event) => setFormField('programCode', event.target.value)}
                  disabled={Boolean(editingSchedule) || busy}
                  aria-invalid={Boolean(fieldErrors.programCode)}
                  required
                >
                  <option value="">Choose a course</option>
                  {programs.map((program) => (
                    <option key={program.code} value={program.code}>
                      {program.code} · {program.name}{program.status === 'INACTIVE' ? ' (inactive)' : ''}
                    </option>
                  ))}
                </select>
                {fieldErrors.programCode && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.programCode}</span>}
              </label>
            </div>

            <label className={label}>
              Tuition rate per unit (PHP)
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                max="90071992547409.91"
                className={fieldClass('tuitionRate')}
                value={form.tuitionRate}
                onChange={(event) => setFormField('tuitionRate', event.target.value)}
                disabled={busy}
                aria-invalid={Boolean(fieldErrors.tuitionRate)}
                aria-describedby={fieldErrors.tuitionRate ? 'tuition-rate-error' : undefined}
                placeholder="e.g. 1250.00"
                required
              />
              {fieldErrors.tuitionRate && (
                <span id="tuition-rate-error" role="alert" className="text-sm font-normal text-red-600">
                  {fieldErrors.tuitionRate}
                </span>
              )}
            </label>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-ink">Fixed fee items</h4>
                  <p className="text-xs font-normal text-muted">Each named fee applies to this course and period.</p>
                </div>
                <button
                  type="button"
                  onClick={addFeeRow}
                  disabled={busy || form.fixedFees.length >= MAX_FIXED_FEES}
                  className="rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ios-blue hover:bg-surface disabled:opacity-50"
                >
                  Add fixed fee
                </button>
              </div>
              {fieldErrors.fixedFees && (
                <p role="alert" className="text-sm text-red-600">{fieldErrors.fixedFees}</p>
              )}
              {form.fixedFees.length === 0 && (
                <p className="rounded-xl bg-surface px-3 py-3 text-sm text-muted">No fixed fee items added.</p>
              )}
              {form.fixedFees.map((fee) => (
                <div key={fee.rowId} className="grid gap-3 rounded-xl border border-line p-3 sm:grid-cols-[1fr_12rem_auto]">
                  <label className={label}>
                    Fee name
                    <input
                      className={fieldClass('feeName-' + fee.rowId)}
                      value={fee.name}
                      minLength={1}
                      maxLength={80}
                      onChange={(event) => updateFeeRow(fee.rowId, 'name', event.target.value)}
                      disabled={busy}
                      aria-invalid={Boolean(fieldErrors['feeName-' + fee.rowId])}
                      required
                    />
                    {fieldErrors['feeName-' + fee.rowId] && (
                      <span role="alert" className="text-sm font-normal text-red-600">
                        {fieldErrors['feeName-' + fee.rowId]}
                      </span>
                    )}
                  </label>
                  <label className={label}>
                    Amount (PHP)
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      max="90071992547409.91"
                      className={fieldClass('feeAmount-' + fee.rowId)}
                      value={fee.amount}
                      onChange={(event) => updateFeeRow(fee.rowId, 'amount', event.target.value)}
                      disabled={busy}
                      aria-invalid={Boolean(fieldErrors['feeAmount-' + fee.rowId])}
                      required
                    />
                    {fieldErrors['feeAmount-' + fee.rowId] && (
                      <span role="alert" className="text-sm font-normal text-red-600">
                        {fieldErrors['feeAmount-' + fee.rowId]}
                      </span>
                    )}
                  </label>
                  <button
                    type="button"
                    onClick={() => removeFeeRow(fee.rowId)}
                    disabled={busy}
                    className="self-end rounded-lg px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </form>
        </Drawer>
      )}

      {confirmDelete && (
        <ConfirmDialog
          title="Delete tuition fee schedule?"
          message={
            'This removes the fee configuration for ' + confirmDelete.programCode +
            ' in ' + confirmDelete.periodKey + '. It does not change existing student enrollment records.'
          }
          confirmLabel="Delete schedule"
          danger
          requireText={confirmDelete.periodKey + '/' + confirmDelete.programCode}
          onConfirm={() => deleteSchedule(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  )
}

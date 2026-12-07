import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from '../firebase'
import shared from 'edugate-shared'

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000'
const {
  HttpError,
  cleanMobile,
  cleanPersonName,
  readFirstName,
  readMiddleName,
  readLastName,
  readStudentEmail,
  readPassword,
  readMobile,
} = shared
const FIELD_ORDER = ['enrollmentType', 'firstName', 'middleName', 'lastName', 'email', 'password', 'admitType', 'programCode', 'yearLevel', 'contactNumber']
const REGISTRATION_STEPS = [
  { number: 1, title: 'Student type', shortTitle: 'Type' },
  { number: 2, title: 'Program details', shortTitle: 'Program' },
  { number: 3, title: 'Personal information', shortTitle: 'Details' },
  { number: 4, title: 'Review & finish', shortTitle: 'Finish' },
]
function validationMessage(validate) {
  try {
    validate()
    return ''
  } catch (error) {
    if (error instanceof HttpError) return error.message
    throw error
  }
}

export default function Register() {
  const navigate = useNavigate()
  const [programs, setPrograms] = useState([])
  const [form, setForm] = useState({
    enrollmentType: 'NEW',
    firstName: '',
    middleName: '',
    lastName: '',
    email: '',
    password: '',
    programCode: '',
    admitType: 'NEW_ENROLLEE',
    yearLevel: '1',
    contactNumber: '',
  })
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState(1)
  const [showPassword, setShowPassword] = useState(false)
  const fieldRefs = useRef({})

  useEffect(() => {
    fetch(API + '/api/students/programs')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setPrograms(data)
          if (data[0]) setForm((f) => ({ ...f, programCode: f.programCode || data[0].code }))
        }
      })
      .catch(() => {})
  }, [])

  const set = (key) => (e) => {
    const raw = e.target.value
    const value = ['firstName', 'middleName', 'lastName'].includes(key)
      ? cleanPersonName(raw)
      : key === 'contactNumber'
        ? cleanMobile(raw)
        : raw
    setForm((current) => ({ ...current, [key]: value }))
    setFieldErrors((current) => ({ ...current, [key]: '' }))
    setError('')
  }

  function focusFirstInvalid(errors) {
    const firstInvalid = FIELD_ORDER.find((key) => errors[key])
    if (!firstInvalid) return
    const input = fieldRefs.current[firstInvalid]
    if (input) {
      input.scrollIntoView({ behavior: 'smooth', block: 'center' })
      input.focus({ preventScroll: true })
    }
  }

  function validateForm(targetStep) {
    const errors = {}
    if (!targetStep || targetStep === 1) {
      if (form.enrollmentType !== 'NEW') {
        errors.enrollmentType = 'Choose New to start an application, or log in if you already have an account.'
      }
    }
    if (!targetStep || targetStep === 2) {
      if (!form.admitType) errors.admitType = 'Select an admit type.'
      if (!form.programCode) errors.programCode = 'Select a course or program.'
      const yearLevel = Number(form.yearLevel)
      if (
        form.admitType !== 'NEW_ENROLLEE' &&
        (!Number.isInteger(yearLevel) || yearLevel < 1 || yearLevel > Number(selectedProgram?.years || 4))
      ) {
        errors.yearLevel = 'Select a valid year level.'
      }
    }
    if (!targetStep || targetStep === 3) {
      const firstNameError = validationMessage(() => readFirstName(form.firstName))
      const middleNameError = validationMessage(() => readMiddleName(form.middleName))
      const lastNameError = validationMessage(() => readLastName(form.lastName))
      const emailError = validationMessage(() => readStudentEmail(form.email))
      const passwordError = validationMessage(() => readPassword(form.password))
      const contactNumberError = validationMessage(() => readMobile(form.contactNumber))
      if (firstNameError) errors.firstName = firstNameError
      if (middleNameError) errors.middleName = middleNameError
      if (lastNameError) errors.lastName = lastNameError
      if (emailError) errors.email = emailError
      if (passwordError) errors.password = passwordError
      if (contactNumberError) errors.contactNumber = contactNumberError
    }
    return errors
  }

  async function continueToNextStep(e) {
    e.preventDefault()
    const errors = validateForm(step)
    setFieldErrors((current) => ({ ...current, ...errors }))
    if (Object.keys(errors).length > 0) {
      focusFirstInvalid(errors)
      return
    }

    if (step === 3) {
      setBusy(true)
      try {
        const response = await fetch(API + '/api/students/register/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firstName: form.firstName,
            middleName: form.middleName,
            lastName: form.lastName,
            email: form.email,
          }),
        })
        const result = await response.json()
        if (!response.ok) {
          if (result.field) {
            const fieldErrors = { [result.field]: result.error || 'Check this field and try again.' }
            setFieldErrors((current) => ({ ...current, ...fieldErrors }))
            focusFirstInvalid(fieldErrors)
          } else {
            setError(result.error || 'Could not check these details. Please try again.')
          }
          return
        }
      } catch {
        setError('Could not connect to the server to check your details. Please try again.')
        return
      } finally {
        setBusy(false)
      }
    }

    setError('')
    setFieldErrors({})
    setStep((current) => Math.min(current + 1, REGISTRATION_STEPS.length))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function goToPreviousStep() {
    setError('')
    setFieldErrors({})
    setStep((current) => Math.max(current - 1, 1))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setError('')
    const validationErrors = validateForm()
    setFieldErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) {
      const firstInvalid = FIELD_ORDER.find((key) => validationErrors[key])
      const invalidStep = ['enrollmentType'].includes(firstInvalid)
        ? 1
        : ['admitType', 'programCode', 'yearLevel'].includes(firstInvalid)
          ? 2
          : 3
      setStep(invalidStep)
      window.setTimeout(() => focusFirstInvalid(validationErrors), 0)
      return
    }
    setBusy(true)

    try {
      const res = await fetch(API + '/api/students/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          applicantType:
            form.admitType === 'NEW_ENROLLEE'
              ? 'FRESHMAN'
              : form.admitType,
          yearLevel: form.admitType === 'NEW_ENROLLEE' ? 1 : Number(form.yearLevel),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        if (FIELD_ORDER.includes(data.field)) {
          const errors = { [data.field]: data.error || 'Check this field and try again.' }
          setFieldErrors(errors)
          const invalidStep = ['enrollmentType'].includes(data.field)
            ? 1
            : ['admitType', 'programCode', 'yearLevel'].includes(data.field)
              ? 2
              : 3
          setStep(invalidStep)
          window.setTimeout(() => focusFirstInvalid(errors), 0)
        } else {
          setError(data.error || 'Could not complete registration')
        }
        setBusy(false)
        return
      }

      const cred = await signInWithEmailAndPassword(auth, form.email.trim(), form.password)
      let verificationSendFailed = false
      try {
        await sendEmailVerification(cred.user)
      } catch {
        verificationSendFailed = true
      }
      await cred.user.getIdToken(true)
      navigate('/student', { state: { verificationSendFailed } })
    } catch {
      setError('Could not connect to the server. Make sure the backend is running.')
      setBusy(false)
    }
  }

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-ios-blue'
  const label = 'flex flex-col gap-1.5 text-sm font-medium'
  const fieldClass = (key) =>
    `${field} ${fieldErrors[key] ? 'border border-red-500 text-red-600 focus:ring-red-500' : ''}`
  const fieldError = (key) =>
    fieldErrors[key] ? (
      <span id={`${key}-error`} role="alert" className="text-sm font-normal text-red-600">
        {fieldErrors[key]}
      </span>
    ) : null

  const selectedProgram = programs.find((program) => program.code === form.programCode)

  return (
    <div className="playful-page-background min-h-screen px-4 py-8 sm:px-6 sm:py-12">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
            <h1 className="text-2xl font-bold text-ink sm:text-3xl">Online Application</h1>
          </div>
          <Link
            to="/"
            className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface"
          >
            Back home
          </Link>
        </div>

        <ol
          aria-label="Registration progress"
          className="relative mb-5 grid grid-cols-4 overflow-hidden rounded-[24px] border border-line bg-white/75 p-2 shadow-sm backdrop-blur-xl"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-[12.5%] right-[12.5%] top-[31px] h-0 border-t border-dashed border-border-subtle"
          >
            <span
              className="absolute left-0 top-[-1px] block h-0.5 rounded-full bg-soft-gold transition-[width] duration-300"
              style={{ width: `${((step - 1) / (REGISTRATION_STEPS.length - 1)) * 100}%` }}
            />
          </span>
          {REGISTRATION_STEPS.map((item) => {
            const complete = step > item.number
            const active = step === item.number
            return (
              <li key={item.number} aria-current={active ? 'step' : undefined} className="relative z-10 min-w-0 px-1 py-2 text-center">
                <span
                  className={`mx-auto flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ring-4 ring-white ${
                    active
                      ? 'bg-soft-gold text-navy-primary ring-4 ring-warm-beige'
                      : complete
                        ? 'bg-slate-800 text-white'
                        : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {complete ? '✓' : item.number}
                </span>
                <span className={`relative mt-2 block truncate text-[10px] font-medium sm:text-xs ${active ? 'text-slate-900' : 'text-slate-500'}`}>
                  <span className="sm:hidden">{item.shortTitle}</span>
                  <span className="hidden sm:inline">{item.title}</span>
                </span>
              </li>
            )
          })}
        </ol>

        <form
          noValidate
          onSubmit={step === REGISTRATION_STEPS.length ? handleSubmit : continueToNextStep}
          className="space-y-6 rounded-[28px] border border-white/85 bg-white/85 p-5 shadow-[0_12px_36px_rgba(15,23,42,0.07)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-8"
        >
          {error && (
            <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          {step === 1 && (
            <section aria-labelledby="student-type-heading" className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-navy-primary">Stage 1 of 4</p>
                <h2 id="student-type-heading" className="mt-1 text-xl font-semibold text-ink sm:text-2xl">
                  What type of student are you?
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Choose the path that matches your current enrollment status.
                </p>
              </div>

              <div className="space-y-3">
                {[
                  {
                    value: 'NEW',
                    title: 'New applicant',
                    description: 'I am applying to APSO University for the first time.',
                  },
                  {
                    value: 'EXISTING',
                    title: 'Existing student',
                    description: 'I already have a student record or account provided by the school.',
                  },
                ].map((option) => (
                  <label
                    key={option.value}
                    className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 transition ${
                      form.enrollmentType === option.value
                        ? 'border-soft-gold bg-warm-beige/70 ring-2 ring-warm-beige'
                        : 'border-line bg-white/70 hover:bg-surface'
                    }`}
                  >
                    <input
                      ref={option.value === 'NEW' ? (element) => { fieldRefs.current.enrollmentType = element } : undefined}
                      type="radio"
                      name="enrollmentType"
                      value={option.value}
                      checked={form.enrollmentType === option.value}
                      onChange={(e) => {
                        set('enrollmentType')(e)
                        setFieldErrors((current) => ({ ...current, enrollmentType: '', admitType: '' }))
                      }}
                      aria-invalid={Boolean(fieldErrors.enrollmentType)}
                      aria-describedby={fieldErrors.enrollmentType ? 'enrollmentType-error' : undefined}
                      className="mt-1 h-4 w-4 accent-soft-gold"
                    />
                    <span>
                      <span className="block text-sm font-semibold text-ink">{option.title}</span>
                      <span className="mt-1 block text-xs text-muted sm:text-sm">{option.description}</span>
                    </span>
                  </label>
                ))}
                {fieldError('enrollmentType')}
              </div>

              {form.enrollmentType === 'EXISTING' && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm">
                  <p className="font-semibold text-ink">Already have a student record?</p>
                  <p className="mt-1 text-muted">
                    Existing student accounts are provided by the school. Continue to sign in rather than creating a new application.
                  </p>
                  <Link to="/login" className="mt-3 inline-flex rounded-full bg-soft-gold px-4 py-2 text-xs font-semibold text-navy-primary hover:brightness-95">
                    Go to student login
                  </Link>
                </div>
              )}
            </section>
          )}

          {step === 2 && (
            <section aria-labelledby="program-heading" className="space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-navy-primary">Stage 2 of 4</p>
                <h2 id="program-heading" className="mt-1 text-xl font-semibold text-ink sm:text-2xl">
                  Choose your program
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Tell us what type of applicant you are and which program you are applying to.
                </p>
              </div>

              <label className={label}>
                Admit type
                <select
                  ref={(element) => { fieldRefs.current.admitType = element }}
                  className={fieldClass('admitType')}
                  value={form.admitType}
                  onChange={(e) => {
                    set('admitType')(e)
                    if (e.target.value === 'NEW_ENROLLEE') {
                      setForm((current) => ({ ...current, yearLevel: '1' }))
                    }
                  }}
                  aria-invalid={Boolean(fieldErrors.admitType)}
                  aria-describedby={fieldErrors.admitType ? 'admitType-error' : undefined}
                >
                  <option value="NEW_ENROLLEE">New Enrollee (Freshman)</option>
                  <option value="SHIFTEE">Shiftee</option>
                  <option value="TRANSFEREE">Transferee</option>
                </select>
                {fieldError('admitType')}
              </label>

              <label className={label}>
                Course / Program
                <select
                  ref={(element) => { fieldRefs.current.programCode = element }}
                  className={fieldClass('programCode')}
                  value={form.programCode}
                  onChange={(e) => {
                    set('programCode')(e)
                    const selected = programs.find((program) => program.code === e.target.value)
                    if (Number(form.yearLevel) > Number(selected?.years || 4)) {
                      setForm((current) => ({ ...current, yearLevel: '1' }))
                    }
                  }}
                  aria-invalid={Boolean(fieldErrors.programCode)}
                  aria-describedby={fieldErrors.programCode ? 'programCode-error' : undefined}
                >
                  <option value="">Choose a course</option>
                  {programs.map((program) => (
                    <option key={program.code} value={program.code}>
                      {program.code} — {program.name}
                    </option>
                  ))}
                </select>
                {fieldError('programCode')}
              </label>

              {form.admitType === 'NEW_ENROLLEE' ? (
                <div className="rounded-2xl border border-blue-100 bg-blue-50/70 p-4">
                  <p className="text-sm font-semibold text-ink">Starting year level</p>
                  <p className="mt-1 text-sm text-muted">
                    New enrollees begin in Year 1. Your academic standing will be confirmed during evaluation.
                  </p>
                  <p className="mt-3 inline-flex rounded-full bg-white px-3 py-1 text-xs font-semibold text-navy-primary">
                    Year 1
                  </p>
                </div>
              ) : (
                <label className={label}>
                  Intended year level
                  <select
                    ref={(element) => { fieldRefs.current.yearLevel = element }}
                    className={fieldClass('yearLevel')}
                    value={form.yearLevel}
                    onChange={set('yearLevel')}
                    aria-invalid={Boolean(fieldErrors.yearLevel)}
                    aria-describedby={fieldErrors.yearLevel ? 'yearLevel-error' : undefined}
                  >
                    {Array.from({ length: Math.max(1, Number(selectedProgram?.years || 4)) }, (_, index) => (
                      <option key={index + 1} value={index + 1}>
                        {index + 1}{index === 0 ? 'st' : index === 1 ? 'nd' : index === 2 ? 'rd' : 'th'} Year
                      </option>
                    ))}
                  </select>
                  {fieldError('yearLevel')}
                </label>
              )}
            </section>
          )}

          {step === 3 && (
            <section aria-labelledby="personal-info-heading" className="space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-navy-primary">Stage 3 of 4</p>
                <h2 id="personal-info-heading" className="mt-1 text-xl font-semibold text-ink sm:text-2xl">
                  Personal information
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Enter your legal name and account details. We’ll send an email verification link to your inbox.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <label className={label}>
                  First name
                  <input
                    ref={(element) => { fieldRefs.current.firstName = element }}
                    className={fieldClass('firstName')}
                    placeholder="e.g. Juan"
                    minLength={2}
                    maxLength={50}
                    required
                    value={form.firstName}
                    onChange={set('firstName')}
                    aria-invalid={Boolean(fieldErrors.firstName)}
                    aria-describedby={fieldErrors.firstName ? 'firstName-error' : undefined}
                  />
                  {fieldError('firstName')}
                </label>
                <label className={label}>
                  Middle name (optional)
                  <input
                    ref={(element) => { fieldRefs.current.middleName = element }}
                    className={fieldClass('middleName')}
                    placeholder="e.g. Santos"
                    minLength={1}
                    maxLength={50}
                    value={form.middleName}
                    onChange={set('middleName')}
                    aria-invalid={Boolean(fieldErrors.middleName)}
                    aria-describedby={fieldErrors.middleName ? 'middleName-error' : undefined}
                  />
                  {fieldError('middleName')}
                </label>
                <label className={label}>
                  Last name
                  <input
                    ref={(element) => { fieldRefs.current.lastName = element }}
                    className={fieldClass('lastName')}
                    placeholder="e.g. Dela Cruz"
                    minLength={2}
                    maxLength={50}
                    required
                    value={form.lastName}
                    onChange={set('lastName')}
                    aria-invalid={Boolean(fieldErrors.lastName)}
                    aria-describedby={fieldErrors.lastName ? 'lastName-error' : undefined}
                  />
                  {fieldError('lastName')}
                </label>
              </div>

              <label className={label}>
                Personal email address
                <input
                  ref={(element) => { fieldRefs.current.email = element }}
                  type="email"
                  className={fieldClass('email')}
                  placeholder="you@example.com"
                  minLength={6}
                  maxLength={254}
                  required
                  value={form.email}
                  onChange={set('email')}
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'email-error' : undefined}
                />
                {fieldError('email')}
              </label>

              <label className={label}>
                Password
                <div className="relative">
                  <input
                    ref={(element) => { fieldRefs.current.password = element }}
                    type={showPassword ? 'text' : 'password'}
                    className={`${fieldClass('password')} pr-20`}
                    placeholder="Enter a password"
                    value={form.password}
                    onChange={set('password')}
                    minLength={8}
                    maxLength={64}
                    required
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'password-error' : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    className="absolute inset-y-0 right-3 my-auto h-8 rounded-full px-2 text-xs font-semibold text-navy-primary hover:bg-warm-beige"
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {fieldError('password')}
              </label>

              <label className={label}>
                Contact number (optional)
                <input
                  ref={(element) => { fieldRefs.current.contactNumber = element }}
                  className={fieldClass('contactNumber')}
                  placeholder="e.g. 09171234567"
                  type="tel"
                  inputMode="numeric"
                  maxLength={11}
                  value={form.contactNumber}
                  onChange={set('contactNumber')}
                  aria-invalid={Boolean(fieldErrors.contactNumber)}
                  aria-describedby={fieldErrors.contactNumber ? 'contactNumber-error' : undefined}
                />
                {fieldError('contactNumber')}
              </label>
            </section>
          )}

          {step === 4 && (
            <section aria-labelledby="review-heading" className="space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-navy-primary">Stage 4 of 4</p>
                <h2 id="review-heading" className="mt-1 text-xl font-semibold text-ink sm:text-2xl">
                  Review your application
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Check your details before creating your account. You can go back to edit any section.
                </p>
              </div>

              <div className="divide-y divide-slate-200 rounded-2xl border border-line bg-white/70 px-4">
                {[
                  ['Student type', 'New applicant'],
                  ['Admit type', form.admitType === 'NEW_ENROLLEE' ? 'New Enrollee (Freshman)' : form.admitType === 'SHIFTEE' ? 'Shiftee' : 'Transferee'],
                  ['Program', selectedProgram ? `${selectedProgram.code} — ${selectedProgram.name}` : form.programCode],
                  ['Intended year level', `Year ${form.yearLevel}`],
                  ['Full name', [form.firstName, form.middleName, form.lastName].filter(Boolean).join(' ')],
                  ['Email', form.email.trim()],
                  ['Contact number', form.contactNumber.trim() || 'Not provided'],
                ].map(([labelText, value]) => (
                  <div key={labelText} className="flex flex-col gap-1 py-3 sm:flex-row sm:justify-between sm:gap-4">
                    <span className="text-xs font-medium text-muted">{labelText}</span>
                    <span className="break-words text-sm font-semibold text-ink sm:text-right">{value}</span>
                  </div>
                ))}
              </div>
              <p className="rounded-xl bg-blue-50 px-4 py-3 text-xs leading-relaxed text-blue-900">
                After you finish, we’ll create your student account and send an email verification link. You’ll then continue to the requirements and appointment stage.
              </p>
            </section>
          )}

          <div className="flex flex-col-reverse gap-3 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row">
              {step > 1 && (
                <button
                  type="button"
                  onClick={goToPreviousStep}
                  disabled={busy}
                  className="rounded-full border border-line bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:bg-surface disabled:opacity-50"
                >
                  Back
                </button>
              )}
              {step === 1 && (
                <Link to="/login" className="self-center text-sm font-medium text-ios-blue hover:underline">
                  Already have an account? Log in
                </Link>
              )}
            </div>
            {step < 4 ? (
              <button
                type="submit"
                disabled={busy || (step === 1 && form.enrollmentType === 'EXISTING')}
                className="rounded-full bg-ios-blue px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy && step === 3 ? 'Checking details...' : 'Continue'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-ios-blue px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-ios-blue-dark disabled:opacity-50"
              >
                {busy ? 'Creating account...' : 'Finish & create account'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}
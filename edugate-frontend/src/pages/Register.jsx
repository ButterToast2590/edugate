import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { sendEmailVerification, signInWithEmailAndPassword } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
import CloudWaveDivider from '../components/CloudWaveDivider'
import ConfirmDialog from '../components/ConfirmDialog'
import shared from 'edugate-shared'
import {
  getAssignedProgramCode,
  resolveRegistrationProgramDefault,
} from '../lib/registrationProgram'
import './Register.css'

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
const FIELD_ORDER = ['enrollmentType', 'firstName', 'middleName', 'lastName', 'email', 'password', 'confirmPassword', 'admitType', 'programCode', 'yearLevel', 'contactNumber']
const REGISTRATION_DRAFT_STORAGE_KEY = 'edugate_reg_draft_v1'
const EMPTY_REGISTRATION_FORM = {
  enrollmentType: 'NEW',
  firstName: '',
  middleName: '',
  lastName: '',
  email: '',
  password: '',
  confirmPassword: '',
  programCode: '',
  admitType: 'NEW_ENROLLEE',
  yearLevel: '1',
  contactNumber: '',
}
const REGISTRATION_STEPS = [
  { number: 1, title: 'Student type' },
  { number: 2, title: 'Program details' },
  { number: 3, title: 'Personal information' },
  { number: 4, title: 'Review & finish' },
]

function clearStoredRegistrationDraft() {
  try {
    window.sessionStorage.removeItem(REGISTRATION_DRAFT_STORAGE_KEY)
    return true
  } catch {
    return false
  }
}

function validationMessage(validate) {
  try {
    validate()
    return ''
  } catch (error) {
    if (error instanceof HttpError) return error.message
    throw error
  }
}

function readRegistrationDraft() {
  try {
    const storedDraft = window.sessionStorage.getItem(REGISTRATION_DRAFT_STORAGE_KEY)
    if (!storedDraft) return { draft: null, warning: '' }

    const parsedDraft = JSON.parse(storedDraft)
    if (
      !parsedDraft ||
      parsedDraft.version !== 1 ||
      !parsedDraft.form ||
      typeof parsedDraft.form !== 'object'
    ) {
      window.sessionStorage.removeItem(REGISTRATION_DRAFT_STORAGE_KEY)
      return { draft: null, warning: '' }
    }

    const savedForm = parsedDraft.form
    const restoredForm = { ...EMPTY_REGISTRATION_FORM }
    const stringFields = {
      firstName: 50,
      middleName: 50,
      lastName: 50,
      email: 254,
      programCode: 100,
      yearLevel: 2,
      contactNumber: 11,
    }

    for (const [fieldName, maximumLength] of Object.entries(stringFields)) {
      const fieldValue = savedForm[fieldName]
      if (typeof fieldValue === 'string' && fieldValue.length <= maximumLength) {
        restoredForm[fieldName] = fieldValue
      }
    }
    if (['NEW', 'EXISTING'].includes(savedForm.enrollmentType)) {
      restoredForm.enrollmentType = savedForm.enrollmentType
    }
    if (['NEW_ENROLLEE', 'SHIFTEE', 'TRANSFEREE'].includes(savedForm.admitType)) {
      restoredForm.admitType = savedForm.admitType
    }

    const restoredStep =
      Number.isInteger(parsedDraft.step) && parsedDraft.step >= 1 && parsedDraft.step <= 4
        ? parsedDraft.step
        : 1

    return { draft: { form: restoredForm, step: restoredStep }, warning: '' }
  } catch {
    clearStoredRegistrationDraft()
    return {
      draft: null,
      warning: 'This tab could not restore a saved application draft. You can continue with a new application.',
    }
  }
}

function hasRegistrationDraftContent(form, step) {
  return (
    step > 1 ||
    form.enrollmentType !== 'NEW' ||
    form.admitType !== 'NEW_ENROLLEE' ||
    form.yearLevel !== '1' ||
    Boolean(
      form.firstName.trim() ||
      form.middleName.trim() ||
      form.lastName.trim() ||
      form.email.trim() ||
      form.contactNumber.trim()
    )
  )
}

function persistRegistrationDraft(form, step) {
  if (!hasRegistrationDraftContent(form, step)) {
    return clearStoredRegistrationDraft()
      ? ''
      : 'This tab could not clear the saved application draft.'
  }

  try {
    window.sessionStorage.setItem(
      REGISTRATION_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        step,
        form: {
          enrollmentType: form.enrollmentType,
          firstName: form.firstName,
          middleName: form.middleName,
          lastName: form.lastName,
          email: form.email,
          programCode: form.programCode,
          admitType: form.admitType,
          yearLevel: form.yearLevel,
          contactNumber: form.contactNumber,
        },
      })
    )
    return ''
  } catch {
    return 'This tab could not save your application draft. Avoid refreshing until you finish or copy your details elsewhere.'
  }
}

function ApplicationGuidancePanel({ step, form, selectedProgram }) {
  const admitTypeLabel =
    form.admitType === 'NEW_ENROLLEE'
      ? 'New Enrollee (Freshman)'
      : form.admitType === 'SHIFTEE'
        ? 'Shiftee'
        : 'Transferee'

  return (
    <aside
      aria-label="Application guidance"
      className="border-t border-border-subtle bg-warm-beige p-6 sm:p-8 lg:border-l lg:border-t-0"
    >
      {step === 1 && (
        <div className="space-y-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-text-secondary">
              Getting started
            </p>
            <h2 className="mt-2 text-2xl font-black text-navy-primary">Choose your student type</h2>
            <p className="mt-3 leading-7 text-text-secondary">
              Select the option that matches your enrollment status.
            </p>
          </div>
          <div className="space-y-3">
            <div className="rounded-[18px] border border-border-subtle bg-card-surface p-4">
              <h3 className="font-bold text-navy-primary">New applicant</h3>
              <p className="mt-1 text-sm leading-6 text-text-secondary">
                Applying to APSO University for the first time.
              </p>
            </div>
            <div className="rounded-[18px] border border-border-subtle bg-card-surface p-4">
              <h3 className="font-bold text-navy-primary">Existing student</h3>
              <p className="mt-1 text-sm leading-6 text-text-secondary">
                Sign in with the student account provided by the school.
              </p>
            </div>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-text-secondary">
              Your selection
            </p>
            <h2 className="mt-2 text-2xl font-black text-navy-primary">Program details</h2>
          </div>
          <div className="rounded-[18px] border border-border-subtle bg-card-surface p-5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Course / Program
            </p>
            <p className="mt-2 text-lg font-bold leading-7 text-navy-primary">
              {selectedProgram?.name || 'Choose a course or program.'}
            </p>
            <dl className="mt-5 space-y-4 border-t border-border-subtle pt-4">
              <div>
                <dt className="text-xs font-semibold text-text-secondary">Program code</dt>
                <dd className="mt-1 font-bold text-navy-primary">
                  {selectedProgram?.code || 'Not selected'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-text-secondary">Starting year level</dt>
                <dd className="mt-1 font-bold text-navy-primary">
                  Year {form.admitType === 'NEW_ENROLLEE' ? '1' : form.yearLevel}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-text-secondary">Admit type</dt>
                <dd className="mt-1 font-bold text-navy-primary">{admitTypeLabel}</dd>
              </div>
            </dl>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-text-secondary">
              Account details
            </p>
            <h2 className="mt-2 text-2xl font-black text-navy-primary">Account security</h2>
            <p className="mt-3 leading-7 text-text-secondary">
              Use an email address you can access. An email verification link is sent after registration.
            </p>
          </div>
          <div className="rounded-[18px] border border-border-subtle bg-card-surface p-5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Password
            </p>
            <p className="mt-2 text-lg font-bold text-navy-primary">8 to 64 characters</p>
          </div>
          <div className="rounded-[18px] border border-border-subtle bg-card-surface p-5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Selected program
            </p>
            <p className="mt-2 font-bold leading-6 text-navy-primary">
              {selectedProgram?.name || 'No program selected'}
            </p>
            {selectedProgram && (
              <p className="mt-1 text-sm text-text-secondary">{selectedProgram.code}</p>
            )}
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-6">
          <div>
            <p className="text-sm font-bold uppercase tracking-[0.16em] text-text-secondary">
              After you finish
            </p>
            <h2 className="mt-2 text-2xl font-black text-navy-primary">What happens next</h2>
          </div>
          <ol className="space-y-4">
            {[
              'We create your student account.',
              'We send an email verification link.',
              'Continue to the requirements and appointment stage.',
            ].map((item, index) => (
              <li key={item} className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-soft-gold font-bold text-navy-primary">
                  {index + 1}
                </span>
                <span className="pt-1 leading-6 text-navy-primary">{item}</span>
              </li>
            ))}
          </ol>
          <div className="rounded-[18px] border border-border-subtle bg-card-surface p-5">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-secondary">
              Selected program
            </p>
            <p className="mt-2 font-bold leading-6 text-navy-primary">
              {selectedProgram?.name || 'No program selected'}
            </p>
          </div>
        </div>
      )}
    </aside>
  )
}

export default function Register() {
  const navigate = useNavigate()
  const [storedDraftResult] = useState(readRegistrationDraft)
  const [draftStorageWarning, setDraftStorageWarning] = useState(storedDraftResult.warning)
  const [programs, setPrograms] = useState([])
  const [programLoadError, setProgramLoadError] = useState('')
  const [programAssignmentNotice, setProgramAssignmentNotice] = useState('')
  const [registrationProgramDefaultCode, setRegistrationProgramDefaultCode] = useState('')
  const [isProgramDefaultsLoading, setIsProgramDefaultsLoading] = useState(true)
  const [form, setForm] = useState(() => ({
    ...EMPTY_REGISTRATION_FORM,
    ...storedDraftResult.draft?.form,
    password: '',
  }))
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState(() => storedDraftResult.draft?.step || 1)
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [hasConfirmedDetails, setHasConfirmedDetails] = useState(false)
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(Boolean(storedDraftResult.draft))
  const [confirmClearDraft, setConfirmClearDraft] = useState(false)
  const fieldRefs = useRef({})
  const hasManuallySelectedProgram = useRef(false)

  useEffect(() => {
    if (!hasUnsavedChanges || !hasRegistrationDraftContent(form, step)) return undefined

    const warnBeforeLeaving = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [form, hasUnsavedChanges, step])

  useEffect(() => {
    let isMounted = true

    async function loadProgramOptionsAndAssignedCourse() {
      try {
        const response = await fetch(API + '/api/students/programs')
        if (!response.ok) throw new Error('Program request failed')
        const programOptions = await response.json()
        if (!Array.isArray(programOptions)) {
          throw new Error('Program options were not returned in the expected format.')
        }
        if (!isMounted) return

        setProgramLoadError('')
        setPrograms(programOptions)
        const draftProgramCode = storedDraftResult.draft?.form?.programCode || ''
        let studentProfileStatus = 'unavailable'
        let assignedProgramCode = ''

        try {
          await auth.authStateReady()
        } catch {
          studentProfileStatus = 'unknown'
        }
        if (!isMounted) return

        if (studentProfileStatus !== 'unknown' && auth.currentUser) {
          const studentProfile = await apiFetch('/api/students/me')
          if (!isMounted) return
          if (studentProfile.error) {
            studentProfileStatus =
              studentProfile.httpStatus === 403 ? 'unavailable' : 'unknown'
          } else {
            studentProfileStatus = 'available'
            assignedProgramCode = getAssignedProgramCode({
              ...studentProfile.profile,
              currentEnrollments: studentProfile.currentEnrollments,
            })
          }
        }

        const defaultSelection = resolveRegistrationProgramDefault(programOptions, {
          assignedProgramCode,
          draftProgramCode,
          studentProfileStatus,
        })
        setProgramAssignmentNotice(defaultSelection.notice)
        setRegistrationProgramDefaultCode(defaultSelection.programCode)
        setForm((currentForm) => {
          if (hasManuallySelectedProgram.current) return currentForm
          return { ...currentForm, programCode: defaultSelection.programCode }
        })
      } catch {
        if (!isMounted) return
        setProgramLoadError(
          'Course and program options could not be loaded. Check your connection and refresh this page to try again.'
        )
      } finally {
        if (isMounted) setIsProgramDefaultsLoading(false)
      }
    }

    loadProgramOptionsAndAssignedCourse()
    return () => {
      isMounted = false
    }
  }, [storedDraftResult])

  const set = (key) => (e) => {
    const raw = e.target.value
    const value = ['firstName', 'middleName', 'lastName'].includes(key)
      ? cleanPersonName(raw)
      : key === 'contactNumber'
        ? cleanMobile(raw)
        : raw
    const updatedForm = { ...form, [key]: value }
    setForm(updatedForm)
    setHasUnsavedChanges(true)
    setDraftStorageWarning(persistRegistrationDraft(updatedForm, step))
    setFieldErrors((current) => ({
      ...current,
      [key]: '',
      ...(key === 'password' || key === 'confirmPassword' ? { confirmPassword: '' } : {}),
    }))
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
      if (!form.confirmPassword) {
        errors.confirmPassword = 'Confirm your password.'
      } else if (form.confirmPassword !== form.password) {
        errors.confirmPassword = 'Passwords do not match.'
      }
      if (contactNumberError) errors.contactNumber = contactNumberError
    }
    return errors
  }

  async function continueToNextStep(e) {
    e.preventDefault()
    if (busy) return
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
    setHasUnsavedChanges(true)
    const nextStep = Math.min(step + 1, REGISTRATION_STEPS.length)
    setDraftStorageWarning(persistRegistrationDraft(form, nextStep))
    setStep(nextStep)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function goToPreviousStep() {
    setError('')
    setFieldErrors({})
    setHasUnsavedChanges(true)
    const previousStep = Math.max(step - 1, 1)
    setDraftStorageWarning(persistRegistrationDraft(form, previousStep))
    setStep(previousStep)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  function clearRegistrationDraft() {
    if (busy || isProgramDefaultsLoading) return
    const storageWasCleared = clearStoredRegistrationDraft()
    hasManuallySelectedProgram.current = false
    setForm({ ...EMPTY_REGISTRATION_FORM, programCode: registrationProgramDefaultCode })
    setError('')
    setFieldErrors({})
    setStep(1)
    setShowPassword(false)
    setHasConfirmedDetails(false)
    setHasUnsavedChanges(false)
    setDraftStorageWarning(
      storageWasCleared ? '' : 'This tab could not clear the saved application draft.'
    )
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (busy) return
    setError('')
    if (!hasConfirmedDetails) {
      setFieldErrors({ confirmation: 'Confirm that the information you entered is correct before submitting.' })
      return
    }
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

    const registrationForm = { ...form }
    delete registrationForm.confirmPassword

    try {
      const res = await fetch(API + '/api/students/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...registrationForm,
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

      const storageWasCleared = clearStoredRegistrationDraft()
      setHasUnsavedChanges(false)
      if (!storageWasCleared) {
        setDraftStorageWarning('Registration is complete, but this tab could not clear the saved application draft.')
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
    'w-full rounded-[18px] border border-border-subtle bg-card-surface px-4 py-3 text-sm text-navy-primary outline-none placeholder:text-text-secondary/70 focus:ring-2 focus:ring-soft-gold'
  const label = 'flex flex-col gap-2 text-sm font-semibold text-navy-primary'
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
    <div className="playful-page-background min-h-screen">
      <header className="playful-hero relative overflow-hidden bg-navy-primary text-card-surface">
        <div className="relative z-10 mx-auto flex max-w-7xl items-center justify-between gap-6 px-5 pb-20 pt-10 sm:px-8 sm:pb-24 sm:pt-14">
          <div className="flex min-w-0 items-center gap-4">
            <APSOUniversityLogo
              surface="dark"
              className="h-16 w-16 rounded-2xl bg-card-surface/10 p-1 sm:h-20 sm:w-20"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold uppercase tracking-[0.2em] text-soft-gold">
                APSO University
              </p>
              <h1 className="mt-2 text-4xl font-black leading-tight sm:text-5xl">
                Online Application
              </h1>
              <p className="mt-2 max-w-xl text-base leading-7 text-card-surface/80 sm:text-lg">
                Complete your application one step at a time.
              </p>
            </div>
          </div>
          <Link
            to="/"
            className="shrink-0 rounded-full border border-card-surface/40 bg-card-surface px-5 py-3 text-sm font-bold text-navy-primary transition hover:bg-warm-beige"
          >
            Back home
          </Link>
        </div>
        <CloudWaveDivider
          fillColor="var(--color-page-surface)"
          className="absolute inset-x-0 bottom-0 z-10 h-12 w-full sm:h-16"
        />
      </header>

      <main className="px-4 pb-12 pt-6 sm:px-6 sm:pb-16 sm:pt-10">
        <div className="mx-auto max-w-7xl overflow-hidden rounded-[32px] border border-border-subtle bg-card-surface shadow-lg">
          <div className="grid min-w-0 grid-cols-1 lg:grid-cols-[minmax(0,1.4fr)_minmax(18rem,0.8fr)]">
            <form
              noValidate
              onSubmit={step === REGISTRATION_STEPS.length ? handleSubmit : continueToNextStep}
              className="min-w-0 space-y-7 p-5 sm:p-8 lg:p-10"
            >
              <ol aria-label="Registration progress" className="application-stepper">
                {REGISTRATION_STEPS.map((item) => {
                  const complete = step > item.number
                  const active = step === item.number
                  const stepState = active ? 'current' : complete ? 'complete' : 'upcoming'
                  return (
                    <li
                      key={item.number}
                      aria-current={active ? 'step' : undefined}
                      className={`application-step application-step--${stepState}`}
                      style={{ zIndex: REGISTRATION_STEPS.length - item.number + 1 }}
                    >
                      <span className="application-step__badge">
                        {complete ? '✓' : item.number}
                      </span>
                      <span className="application-step__label">{item.title}</span>
                    </li>
                  )
                })}
              </ol>

              {draftStorageWarning && (
                <p role="status" className="rounded-[18px] border border-border-subtle bg-pale-oat px-4 py-3 text-sm leading-6 text-navy-primary">
                  {draftStorageWarning}
                </p>
              )}

          {error && (
            <p role="alert" className="rounded-[18px] border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </p>
          )}

          {step === 1 && (
            <section aria-labelledby="student-type-heading" className="space-y-6">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-navy-primary">Stage 1 of 4</p>
                <h2 id="student-type-heading" className="mt-1 text-2xl font-black text-navy-primary sm:text-3xl">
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
                    className={`flex cursor-pointer items-start gap-3 rounded-[20px] border p-5 transition ${
                      form.enrollmentType === option.value
                        ? 'border-soft-gold bg-pale-oat ring-2 ring-soft-gold/40'
                        : 'border-border-subtle bg-card-surface hover:bg-page-surface'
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
                      <span className="block text-sm font-bold text-navy-primary">{option.title}</span>
                      <span className="mt-1 block text-xs text-muted sm:text-sm">{option.description}</span>
                    </span>
                  </label>
                ))}
                {fieldError('enrollmentType')}
              </div>
              {isProgramDefaultsLoading && (
                <p role="status" className="text-sm text-text-secondary">
                  Checking course options and any existing student assignment...
                </p>
              )}

              {form.enrollmentType === 'EXISTING' && (
                <div className="rounded-[20px] border border-border-subtle bg-page-surface p-4 text-sm">
                  <p className="font-semibold text-navy-primary">Already have a student record?</p>
                  <p className="mt-1 text-muted">
                    Existing student accounts are provided by the school. Continue to sign in rather than creating a new application.
                  </p>
                  <Link to="/login/student" className="mt-3 inline-flex rounded-full bg-soft-gold px-4 py-2 text-xs font-semibold text-navy-primary hover:brightness-95">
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
                <h2 id="program-heading" className="mt-1 text-2xl font-black text-navy-primary sm:text-3xl">
                  Choose your program
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Tell us what type of applicant you are and which program you are applying to.
                </p>
              </div>

              {programLoadError && (
                <p role="alert" className="rounded-[18px] border border-border-subtle bg-pale-oat px-4 py-3 text-sm leading-6 text-navy-primary">
                  {programLoadError}
                </p>
              )}
              {programAssignmentNotice && (
                <p role="status" className="rounded-[18px] border border-soft-gold/60 bg-warm-beige px-4 py-3 text-sm leading-6 text-navy-primary">
                  {programAssignmentNotice}
                </p>
              )}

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
                      setDraftStorageWarning(
                        persistRegistrationDraft(
                          { ...form, admitType: e.target.value, yearLevel: '1' },
                          step
                        )
                      )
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
                  disabled={isProgramDefaultsLoading}
                  value={form.programCode}
                  onChange={(e) => {
                    hasManuallySelectedProgram.current = true
                    set('programCode')(e)
                    const selected = programs.find((program) => program.code === e.target.value)
                    if (Number(form.yearLevel) > Number(selected?.years || 4)) {
                      setForm((current) => ({ ...current, yearLevel: '1' }))
                      setDraftStorageWarning(
                        persistRegistrationDraft(
                          { ...form, programCode: e.target.value, yearLevel: '1' },
                          step
                        )
                      )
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
                <div className="rounded-[20px] border border-border-subtle bg-pale-oat p-5">
                  <p className="text-sm font-semibold text-navy-primary">Starting year level</p>
                  <p className="mt-1 text-sm text-muted">
                    New enrollees begin in Year 1. Your academic standing will be confirmed during evaluation.
                  </p>
                  <p className="mt-3 inline-flex rounded-full bg-card-surface px-3 py-1 text-xs font-semibold text-navy-primary">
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
                <h2 id="personal-info-heading" className="mt-1 text-2xl font-black text-navy-primary sm:text-3xl">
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
                Confirm password
                <div className="relative">
                  <input
                    ref={(element) => { fieldRefs.current.confirmPassword = element }}
                    type={showConfirmPassword ? 'text' : 'password'}
                    className={`${fieldClass('confirmPassword')} pr-20`}
                    placeholder="Re-enter your password"
                    value={form.confirmPassword}
                    onChange={set('confirmPassword')}
                    minLength={8}
                    maxLength={64}
                    required
                    aria-invalid={Boolean(fieldErrors.confirmPassword)}
                    aria-describedby={fieldErrors.confirmPassword ? 'confirmPassword-error' : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((visible) => !visible)}
                    aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                    aria-pressed={showConfirmPassword}
                    className="absolute inset-y-0 right-3 my-auto h-8 rounded-full px-2 text-xs font-semibold text-navy-primary hover:bg-warm-beige"
                  >
                    {showConfirmPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {fieldError('confirmPassword')}
              </label>

              <label className={label}>
                Contact number (optional)
                <input
                  ref={(element) => { fieldRefs.current.contactNumber = element }}
                  className={fieldClass('contactNumber')}
                  placeholder="e.g. 09171234567"
                  type="tel"
                  inputMode="numeric"
                  minLength={11}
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
                <h2 id="review-heading" className="mt-1 text-2xl font-black text-navy-primary sm:text-3xl">
                  Review your application
                </h2>
                <p className="mt-1 text-sm text-muted">
                  Check your details before creating your account. You can go back to edit any section.
                </p>
              </div>

              <div className="divide-y divide-border-subtle rounded-[20px] border border-border-subtle bg-card-surface px-4">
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
                    <span className="text-xs font-medium text-text-secondary">{labelText}</span>
                    <span className="break-words text-sm font-semibold text-navy-primary sm:text-right">{value}</span>
                  </div>
                ))}
              </div>
              <p className="rounded-[18px] border border-border-subtle bg-warm-beige px-4 py-3 text-xs leading-relaxed text-navy-primary">
                After you finish, we’ll create your student account and send an email verification link. You’ll then continue to the requirements and appointment stage.
              </p>
              <div>
                <label className="flex cursor-pointer items-start gap-3 rounded-[18px] border border-border-subtle bg-card-surface p-4 text-sm font-semibold text-navy-primary">
                  <input
                    type="checkbox"
                    checked={hasConfirmedDetails}
                    onChange={(event) => {
                      setHasConfirmedDetails(event.target.checked)
                      setFieldErrors((current) => ({ ...current, confirmation: '' }))
                    }}
                    aria-invalid={Boolean(fieldErrors.confirmation)}
                    aria-describedby={fieldErrors.confirmation ? 'confirmation-error' : undefined}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded accent-soft-gold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-primary"
                  />
                  <span>All information that I input is correct</span>
                </label>
                {fieldErrors.confirmation && (
                  <p id="confirmation-error" role="alert" className="mt-2 text-sm font-medium text-red-700">
                    {fieldErrors.confirmation}
                  </p>
                )}
              </div>
            </section>
          )}

          <div className="flex flex-col-reverse gap-3 border-t border-border-subtle pt-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-col gap-3 sm:flex-row">
              {step > 1 && (
                <button
                  type="button"
                  onClick={goToPreviousStep}
                  disabled={busy}
                  className="rounded-full border border-border-subtle bg-card-surface px-6 py-3 text-sm font-bold text-navy-primary transition hover:bg-page-surface disabled:opacity-50"
                >
                  Back
                </button>
              )}
              {hasRegistrationDraftContent(form, step) && (
                <button
                  type="button"
                  onClick={() => setConfirmClearDraft(true)}
                  disabled={busy || isProgramDefaultsLoading}
                  className="rounded-full px-5 py-3 text-sm font-semibold text-text-secondary transition hover:bg-page-surface hover:text-navy-primary disabled:opacity-50"
                >
                  Clear draft
                </button>
              )}
              {step === 1 && (
                <Link to="/login/student" className="self-center text-sm font-semibold text-navy-primary hover:underline">
                  Already have an account? Log in
                </Link>
              )}
            </div>
            {step < 4 ? (
              <button
                type="submit"
                disabled={
                  busy ||
                  (step === 1 &&
                    (form.enrollmentType === 'EXISTING' || isProgramDefaultsLoading))
                }
                className="rounded-full bg-soft-gold px-7 py-3 text-sm font-bold text-navy-primary shadow-sm transition hover:brightness-95 disabled:opacity-50"
              >
                {isProgramDefaultsLoading && step === 1
                  ? 'Checking course options...'
                  : busy && step === 3
                    ? 'Checking details...'
                    : 'Continue'}
              </button>
            ) : (
              <button
                type="submit"
                disabled={busy}
                className="rounded-full bg-soft-gold px-7 py-3 text-sm font-bold text-navy-primary shadow-sm transition hover:brightness-95 disabled:opacity-50"
              >
                {busy ? 'Creating account...' : 'Finish & create account'}
              </button>
            )}
          </div>
            </form>
            <ApplicationGuidancePanel
              step={step}
              form={form}
              selectedProgram={selectedProgram}
            />
          </div>
          {confirmClearDraft && (
            <ConfirmDialog
              title="Clear application draft?"
              message="This will remove the information entered in this application from this tab. This cannot be undone."
              confirmLabel="Clear draft"
              danger
              onConfirm={() => {
                setConfirmClearDraft(false)
                clearRegistrationDraft()
              }}
              onCancel={() => setConfirmClearDraft(false)}
            />
          )}
        </div>
      </main>
    </div>
  )
}
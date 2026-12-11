import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { reload, sendEmailVerification, verifyBeforeUpdateEmail } from 'firebase/auth'
import { apiFetch } from '../api'
import { formatInstructorName, formatStatusLabel } from '../utils/displayLabels'
import { auth } from '../firebase'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
import ConfirmDialog from '../components/ConfirmDialog'
import FreshmanPhaseOne from '../components/FreshmanPhaseOne'
import SignOutButton from '../components/SignOutButton'
import { useToast } from '../components/toastContext'
import { filterBatchGroups, summarizeBatchSchedule } from '../lib/offerings'
import { getRegularEnrollmentStepState } from '../lib/studentProgress'
import {
  findStudentScheduleConflict,
  normalizeCourseKey,
  normalizeOfferingBatchCode,
} from 'edugate-shared'
import shared from 'edugate-shared'
import { readSessionValue, writeSessionValue } from '../utils/safeSessionState'
import { isValidPercentageGrade } from '../utils/inputValidation'
import { createExponentialBackoff } from '../lib/exponentialBackoff'

const QUICK_SCORES = [95, 90, 85, 80, 75]
const STUDENT_TABS = ['enroll', 'checklist', 'enrollment', 'payment']
const { readStudentEmail } = shared

function previewGradeFromRaw(rawText) {
  const trimmed = String(rawText ?? '').trim()
  if (!trimmed) {
    return { valid: false, empty: true, gradePoint: null, error: null }
  }
  const pct = Number(trimmed)
  if (!isValidPercentageGrade(trimmed)) {
    return { valid: false, empty: false, gradePoint: null, error: 'Enter 0 to 100 only' }
  }

  let gp = 5
  if (pct >= 97.5) gp = 1
  else if (pct >= 94.5) gp = 1.25
  else if (pct >= 91.5) gp = 1.5
  else if (pct >= 88.5) gp = 1.75
  else if (pct >= 85.5) gp = 2
  else if (pct >= 81.5) gp = 2.25
  else if (pct >= 77.5) gp = 2.5
  else if (pct >= 75.5) gp = 2.75
  else if (pct >= 74.5) gp = 3

  return { valid: true, empty: false, gradePoint: gp, error: null }
}

function formatDeadlinePH(iso) {
  if (!iso) return 'No deadline set'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return (
    d.toLocaleString('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }) + ' PHT'
  )
}

function formatCurrency(cents) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(cents || 0) / 100)
}

function conflictsWithScheduleFit(offering, excludeSaturday, excludeSevenAm) {
  const slots = Array.isArray(offering.scheduleSlots) ? offering.scheduleSlots : []
  return slots.some((slot) => {
    const day = String(slot?.day || '').trim().toLowerCase()
    const startTime = String(slot?.startTime || '').trim().replace(/\s+/g, '').toUpperCase()
    const isSaturday = day === 'sat' || day.startsWith('saturday')
    const isSevenAm = ['07:00', '07:00AM', '7:00AM'].includes(startTime)
    return (excludeSaturday && isSaturday) || (excludeSevenAm && isSevenAm)
  })
}

function scheduleRows(offering) {
  const slots = Array.isArray(offering.scheduleSlots) ? offering.scheduleSlots : []
  if (slots.length === 0) {
    return [{
      key: 'legacy',
      label: offering.schedule || 'To be announced',
    }]
  }
  return slots.map((slot, index) => ({
    key: `${slot.day}-${slot.startTime}-${index}`,
    label: `${slot.day} ${slot.startTime}–${slot.endTime}`,
  }))
}

function offeringRoomLabel(offering) {
  const slotRooms = Array.isArray(offering.scheduleSlots)
    ? offering.scheduleSlots.map((slot) => String(slot?.room ?? '').trim()).filter(Boolean)
    : []
  const rooms = [...new Set(slotRooms)]
  return rooms.join(', ') || offering.room || 'To be announced'
}

export default function StudentDashboard() {
  const location = useLocation()
  const toastCtx = useToast()
  const showToast = useCallback((message, type = 'info') => {
    if (typeof toastCtx === 'function') return toastCtx(message, type)
    if (typeof toastCtx?.showToast === 'function') return toastCtx.showToast(message, type)
    if (typeof toastCtx?.toast === 'function') return toastCtx.toast(message, type)
    if (typeof toastCtx?.notify === 'function') return toastCtx.notify(message, type)
  }, [toastCtx])

  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [restoredTab] = useState(() =>
    readSessionValue(
      'edugate_student_tab_v1',
      null,
      (savedTab) => STUDENT_TABS.includes(savedTab)
    )
  )
  const [tab, setTabState] = useState(restoredTab || 'enroll')
  const [regularStepOneContinued, setRegularStepOneContinuedState] = useState(() =>
    readSessionValue('edugate_student_step_one_continued_v1', false, (value) => typeof value === 'boolean')
  )
  const [offeringScope, setOfferingScope] = useState('')
  const [selectedIds, setSelectedIds] = useState([])
  const [submitting, setSubmitting] = useState(false)
  const [verificationBusy, setVerificationBusy] = useState(false)
  const [verificationCheckBusy, setVerificationCheckBusy] = useState(false)
  const [verificationCooldown, setVerificationCooldown] = useState(0)
  const [verificationCheckMessage, setVerificationCheckMessage] = useState('')
  const [isEmailChangeFormOpen, setIsEmailChangeFormOpen] = useState(false)
  const [emailChangeDraft, setEmailChangeDraft] = useState('')
  const [emailChangeError, setEmailChangeError] = useState('')
  const [emailChangeBusy, setEmailChangeBusy] = useState(false)
  const verificationCheckInProgress = useRef(false)
  const verificationTimerRef = useRef(null)
  const verificationNextCheckAtRef = useRef(0)
  const checkEmailVerificationRef = useRef(null)
  const [verificationBackoff] = useState(() => createExponentialBackoff({
    baseDelayMs: 30_000,
    maxDelayMs: 4 * 60_000,
    maxFailures: 6,
  }))
  const initialTabInitialized = useRef(Boolean(restoredTab))
  const [droppingId, setDroppingId] = useState('')
  const [confirmDrop, setConfirmDrop] = useState(null)
  const [confirmNotTaken, setConfirmNotTaken] = useState(null)
  const [selectedBatchCode, setSelectedBatchCode] = useState('')
  const [batchStartPreference, setBatchStartPreferenceState] = useState(() =>
    readSessionValue(
      'edugate_student_batch_start_v1',
      'all',
      (value) => ['all', 'morning', 'afternoon'].includes(value)
    )
  )
  const [batchSaturdayPreference, setBatchSaturdayPreferenceState] = useState(() =>
    readSessionValue(
      'edugate_student_batch_saturday_v1',
      'all',
      (value) => ['all', 'without-saturday', 'with-saturday'].includes(value)
    )
  )
  const [showBatchComparison, setShowBatchComparison] = useState(false)
  const [excludeSaturday, setExcludeSaturdayState] = useState(() =>
    readSessionValue('edugate_student_exclude_saturday_v1', false, (value) => typeof value === 'boolean')
  )
  const [excludeSevenAm, setExcludeSevenAmState] = useState(() =>
    readSessionValue('edugate_student_exclude_seven_am_v1', false, (value) => typeof value === 'boolean')
  )
  const [paymentAssessment, setPaymentAssessment] = useState(null)
  const [paymentPlanKey, setPaymentPlanKey] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('CASH')
  const [paymentLoading, setPaymentLoading] = useState(false)
  const [paymentSaving, setPaymentSaving] = useState(false)
  const [paymentError, setPaymentError] = useState('')

  const [rawInputs, setRawInputs] = useState({})
  const [savedRawMap, setSavedRawMap] = useState({})
  const [checklistFilter, setChecklistFilterState] = useState(() =>
    readSessionValue(
      'edugate_student_checklist_filter_v1',
      'all',
      (value) => ['all', 'pending', 'passed', 'unsaved'].includes(value)
    )
  )
  const [savingCode, setSavingCode] = useState('')
  const [savingBatch, setSavingBatch] = useState(false)

  function setTab(nextTab) {
    if (!STUDENT_TABS.includes(nextTab)) return
    setTabState(nextTab)
    writeSessionValue('edugate_student_tab_v1', nextTab)
  }

  function setRegularStepOneContinued(nextValue) {
    setRegularStepOneContinuedState(nextValue)
    writeSessionValue('edugate_student_step_one_continued_v1', nextValue)
  }

  function setBatchStartPreference(nextValue) {
    setBatchStartPreferenceState(nextValue)
    writeSessionValue('edugate_student_batch_start_v1', nextValue)
  }

  function setBatchSaturdayPreference(nextValue) {
    setBatchSaturdayPreferenceState(nextValue)
    writeSessionValue('edugate_student_batch_saturday_v1', nextValue)
  }

  function setExcludeSaturday(nextValue) {
    setExcludeSaturdayState(nextValue)
    writeSessionValue('edugate_student_exclude_saturday_v1', nextValue)
  }

  function setExcludeSevenAm(nextValue) {
    setExcludeSevenAmState(nextValue)
    writeSessionValue('edugate_student_exclude_seven_am_v1', nextValue)
  }

  function setChecklistFilter(nextValue) {
    if (!['all', 'pending', 'passed', 'unsaved'].includes(nextValue)) return
    setChecklistFilterState(nextValue)
    writeSessionValue('edugate_student_checklist_filter_v1', nextValue)
  }

  async function loadPortal() {
    setLoading(true)
    setError('')
    try {
      const res = await apiFetch('/api/students/me')
      if (res.error) throw new Error(res.error)
      setData(res)
      if (!initialTabInitialized.current) {
        const isRegular = String(res.profile?.studentType || '').toUpperCase() === 'REGULAR'
        const hasSubmittedEnrollment = (res.currentEnrollments || []).some(
          (enrollment) => String(enrollment.status || '').toUpperCase() !== 'DROPPED'
        )
        setTab(isRegular && !hasSubmittedEnrollment ? 'checklist' : 'enroll')
        initialTabInitialized.current = true
      }
      setPaymentAssessment(res.paymentAssessment || null)
      setPaymentPlanKey(res.paymentAssessment?.selectedPlan?.id || '')
      setPaymentMethod(res.paymentAssessment?.paymentMethod || 'CASH')
      if (res.currentPeriod?.periodKey && !res.cashierConfirmation) {
        apiFetch('/api/students/me/cashier-confirmation', { method: 'POST' })
          .then((cashierResult) => {
            if (cashierResult.error) {
              console.error('Could not prepare the Cashier confirmation code:', cashierResult.error)
            } else if (cashierResult.cashierConfirmation) {
              setData((current) =>
                current?.currentPeriod?.periodKey === res.currentPeriod.periodKey
                  ? { ...current, cashierConfirmation: cashierResult.cashierConfirmation }
                  : current
              )
            }
          })
          .catch((error) => {
            console.error('Could not prepare the Cashier confirmation code:', error)
          })
      }
      setVerificationCooldown(Number(res.profile?.verificationResendAfterSeconds || 0))

      const nextRaw = {}
      const nextSaved = {}
      for (const item of res.curriculum || []) {
        if (item.gradeSource === 'STUDENT_SELF_INPUT' && item.rawGrade !== null && item.rawGrade !== undefined) {
          const strVal = String(item.rawGrade)
          nextRaw[item.subjectCode] = strVal
          nextSaved[item.subjectCode] = strVal
        }
      }
      setRawInputs(nextRaw)
      setSavedRawMap(nextSaved)
    } catch (err) {
      setError(err.message || 'Could not load student portal')
    } finally {
      setLoading(false)
    }
  }

  async function handleResendVerification() {
    const user = auth.currentUser
    if (!user || verificationBusy || verificationCooldown > 0) return
    setVerificationBusy(true)
    try {
      const request = await apiFetch('/api/students/me/verification-email-request', { method: 'POST' })
      if (request.retryAfterSeconds) setVerificationCooldown(Number(request.retryAfterSeconds))
      if (request.error) {
        showToast(request.error, 'error')
        return
      }

      setVerificationCooldown(Number(request.cooldownSeconds || 60))
      await sendEmailVerification(user)
      showToast('Verification link sent. Check your inbox and spam folder.', 'success')
    } catch (err) {
      showToast(
        err.code === 'auth/too-many-requests'
          ? 'Too many verification requests. Please wait before trying again.'
          : 'Could not send the verification link. Please try again later.',
        'error'
      )
    } finally {
      setVerificationBusy(false)
    }
  }

  async function handleRegistrationEmailChange(event) {
    event.preventDefault()
    if (emailChangeBusy) return

    let normalizedEmail
    try {
      normalizedEmail = readStudentEmail(emailChangeDraft)
    } catch (validationError) {
      setEmailChangeError(validationError.message || 'Enter a valid email address.')
      return
    }

    const user = auth.currentUser
    if (!user) {
      setEmailChangeError('Your sign-in session has expired. Sign in again to change your email.')
      return
    }

    setEmailChangeBusy(true)
    setEmailChangeError('')
    try {
      const request = await apiFetch('/api/students/me/registration-email-change', {
        method: 'POST',
        body: JSON.stringify({ email: normalizedEmail }),
      })
      if (request.retryAfterSeconds) setVerificationCooldown(Number(request.retryAfterSeconds))
      if (request.error) {
        setEmailChangeError(request.error)
        return
      }

      setVerificationCooldown(Number(request.cooldownSeconds || 60))
      await verifyBeforeUpdateEmail(user, normalizedEmail)
      setData((current) =>
        current
          ? {
              ...current,
              profile: {
                ...current.profile,
                pendingEmailChange: normalizedEmail,
              },
            }
          : current
      )
      setEmailChangeDraft('')
      setIsEmailChangeFormOpen(false)
      showToast(
        `A confirmation link was sent to ${normalizedEmail}. Confirm the link to finish changing your email.`,
        'success'
      )
    } catch (error) {
      const messageByAuthError = {
        'auth/email-already-in-use': 'That email address is already associated with an account.',
        'auth/invalid-email': 'Enter a valid email address.',
        'auth/requires-recent-login': 'Sign in again before changing your email address.',
        'auth/too-many-requests': 'Too many requests. Please wait before trying again.',
      }
      setEmailChangeError(
        messageByAuthError[error.code] ||
          'Could not send the email change confirmation. Please try again later.'
      )
    } finally {
      setEmailChangeBusy(false)
    }
  }

  async function handleCopyCashierCode(code) {
    try {
      await navigator.clipboard.writeText(code)
      showToast('Cashier confirmation code copied.', 'success')
    } catch (error) {
      console.error('Could not copy the Cashier confirmation code:', error)
      showToast('Could not copy the code. Select and copy it manually.', 'error')
    }
  }

  async function loadPaymentAssessment() {
    if (paymentLoading || paymentSaving) return
    setPaymentLoading(true)
    setPaymentError('')
    const result = await apiFetch('/api/students/me/payment-assessment')
    setPaymentLoading(false)
    if (result.error) {
      setPaymentError(result.error)
      return
    }
    setPaymentAssessment(result.assessment)
    setPaymentMethod(result.assessment?.paymentMethod || paymentMethod)
    setPaymentPlanKey(result.assessment?.selectedPlan?.id || '')
    setPaymentMethod(result.assessment?.paymentMethod || 'CASH')
  }

  async function savePaymentPlan() {
    if (!paymentPlanKey || paymentSaving || !paymentAssessment) return
    setPaymentSaving(true)
    setPaymentError('')
    const result = await apiFetch('/api/students/me/payment-plan', {
      method: 'POST',
      body: JSON.stringify({ planId: paymentPlanKey, paymentMethod }),
    })
    setPaymentSaving(false)
    if (result.error) {
      setPaymentError(result.error)
      return
    }
    setPaymentAssessment(result.assessment)
    setData((current) =>
      current
        ? {
            ...current,
            paymentAssessment: result.assessment,
            cashierConfirmation: result.cashierConfirmation,
          }
        : current
    )
    showToast('Payment plan saved. Present your Cashier code when paying.', 'success')
  }

  const scheduleVerificationCheck = useCallback((delayMs) => {
    if (verificationTimerRef.current !== null) {
      window.clearTimeout(verificationTimerRef.current)
      verificationTimerRef.current = null
    }
    if (document.visibilityState === 'hidden' || delayMs === null) return

    verificationTimerRef.current = window.setTimeout(() => {
      verificationTimerRef.current = null
      checkEmailVerificationRef.current?.()
    }, delayMs)
  }, [])

  const checkEmailVerification = useCallback(async (manual = false) => {
    const user = auth.currentUser
    if (!user) {
      setVerificationCheckMessage('Your sign-in session has expired. Sign in again to check verification.')
      return
    }
    if (verificationCheckInProgress.current) return
    if (!manual) {
      if (
        document.visibilityState === 'hidden' ||
        verificationBackoff.getState().paused
      ) {
        return
      }
      const remainingDelay = verificationNextCheckAtRef.current - Date.now()
      if (remainingDelay > 0) {
        scheduleVerificationCheck(remainingDelay)
        return
      }
    }

    if (verificationTimerRef.current !== null) {
      window.clearTimeout(verificationTimerRef.current)
      verificationTimerRef.current = null
    }
    verificationCheckInProgress.current = true
    setVerificationCheckBusy(true)
    let nextDelay = null

    const scheduleRetry = (message) => {
      const retry = verificationBackoff.recordFailure()
      const pauseMessage = retry.paused
        ? ' Automatic checking is paused after repeated failures; use Check again to retry.'
        : ' Automatic checks are backing off.'
      setVerificationCheckMessage(message + pauseMessage)
      if (!retry.paused) {
        verificationNextCheckAtRef.current = Date.now() + retry.delayMs
        nextDelay = retry.delayMs
      } else {
        verificationNextCheckAtRef.current = 0
      }
    }

    const resumeNormalChecks = () => {
      verificationBackoff.reset()
      setVerificationCheckMessage('')
      verificationNextCheckAtRef.current = Date.now() + 5000
      nextDelay = 5000
    }

    try {
      await reload(user)
      if (!user.emailVerified) {
        resumeNormalChecks()
        return
      }

      const result = await apiFetch('/api/students/me/verify-email-sync', { method: 'POST' })
      if (result.error) {
        scheduleRetry(result.error)
        return
      }
      if (!result.emailVerified) {
        scheduleRetry('Email verification is not synchronized yet.')
        return
      }

      verificationBackoff.reset()
      verificationNextCheckAtRef.current = 0
      setVerificationCheckMessage('')
      setData((current) =>
        current
          ? {
              ...current,
              profile: {
                ...current.profile,
                emailVerified: true,
                lifecycleStatus: result.lifecycleStatus,
                email: result.email || current.profile.email,
                personalEmail: result.email || current.profile.personalEmail,
                pendingEmailChange: '',
              },
            }
          : current
      )
      setVerificationCooldown(0)
      showToast('Email verified. You can now enroll in classes.', 'success')
    } catch (err) {
      scheduleRetry(err.message || 'We could not check your verification status just now.')
    } finally {
      verificationCheckInProgress.current = false
      setVerificationCheckBusy(false)
      if (nextDelay !== null) scheduleVerificationCheck(nextDelay)
    }
  }, [scheduleVerificationCheck, showToast, verificationBackoff])

  const isProfileEmailVerified = data?.profile?.emailVerified

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Initial portal load hydrates async server state.
    loadPortal()
  }, [])

  useEffect(() => {
    checkEmailVerificationRef.current = checkEmailVerification
    if (isProfileEmailVerified !== false) {
      if (verificationTimerRef.current !== null) {
        window.clearTimeout(verificationTimerRef.current)
        verificationTimerRef.current = null
      }
      return undefined
    }

    const checkWhenVisible = () => {
      if (document.visibilityState === 'hidden') {
        if (verificationTimerRef.current !== null) {
          window.clearTimeout(verificationTimerRef.current)
          verificationTimerRef.current = null
        }
        return
      }
      if (verificationBackoff.getState().paused) return

      const remainingDelay = verificationNextCheckAtRef.current - Date.now()
      if (remainingDelay > 0) {
        scheduleVerificationCheck(remainingDelay)
      } else {
        checkEmailVerificationRef.current?.()
      }
    }
    checkWhenVisible()
    document.addEventListener('visibilitychange', checkWhenVisible)
    window.addEventListener('focus', checkWhenVisible)
    return () => {
      if (verificationTimerRef.current !== null) {
        window.clearTimeout(verificationTimerRef.current)
        verificationTimerRef.current = null
      }
      document.removeEventListener('visibilitychange', checkWhenVisible)
      window.removeEventListener('focus', checkWhenVisible)
    }
  }, [
    checkEmailVerification,
    isProfileEmailVerified,
    scheduleVerificationCheck,
    verificationBackoff,
  ])

  useEffect(() => {
    if (verificationCooldown <= 0) return undefined
    const timer = window.setTimeout(() => {
      setVerificationCooldown((remaining) => Math.max(0, remaining - 1))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [verificationCooldown])

  const activeOfferingScope =
    offeringScope ||
    (String(data?.profile?.studentType || '').toUpperCase() === 'IRREGULAR'
      ? 'all'
      : 'curriculum')

  const visibleOfferings = useMemo(() => {
    const list = data?.offerings || []
    if (activeOfferingScope === 'curriculum') {
      return list.filter((o) => o.inCurriculum)
    }
    return list
  }, [data, activeOfferingScope])

  const dirtyCodes = useMemo(() => {
    const list = []
    for (const item of data?.curriculum || []) {
      if (item.verificationStatus === 'VERIFIED') continue
      const currentDraft = String(rawInputs[item.subjectCode] ?? '').trim()
      const baseline = String(savedRawMap[item.subjectCode] ?? '').trim()
      if (currentDraft !== '' && currentDraft !== baseline) {
        list.push(item.subjectCode)
      }
    }
    return list
  }, [data, rawInputs, savedRawMap])

  const groupedCurriculum = useMemo(() => {
    const dirtySet = new Set(dirtyCodes)
    const filtered = (data?.curriculum || []).filter((item) => {
      if (checklistFilter === 'pending') {
        return ['PENDING', 'NOT_MARKED', 'GRADE_REVIEW_PENDING', 'GRADE_REJECTED'].includes(item.status)
      }
      if (checklistFilter === 'passed') return item.status === 'PASSED'
      if (checklistFilter === 'unsaved') return dirtySet.has(item.subjectCode)
      return true
    })

    const map = new Map()
    for (const item of filtered) {
      const key = `Year ${item.year} • Term ${item.semester}`
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(item)
    }
    return Array.from(map.entries())
  }, [data, checklistFilter, dirtyCodes])

  const activeEnrollments = useMemo(
    () => (data?.currentEnrollments || []).filter((e) => !['DROPPED', 'REJECTED'].includes(e.status)),
    [data]
  )
  const finalizedEnrollments = useMemo(
    () => activeEnrollments.filter((enrollment) => enrollment.status === 'APPROVED'),
    [activeEnrollments]
  )
  const rejectedEnrollments = useMemo(
    () => (data?.currentEnrollments || []).filter((enrollment) => enrollment.status === 'REJECTED'),
    [data]
  )
  const submittedEnrollments = useMemo(
    () => (data?.currentEnrollments || []).filter((enrollment) => enrollment.status !== 'DROPPED'),
    [data]
  )
  const submittedSchedule = useMemo(
    () =>
      submittedEnrollments
        .map((enrollment) => {
          const offering = (data?.offerings || []).find(
            (item) => item.id === enrollment.offeringId
          )
          return {
            ...offering,
            ...enrollment,
            scheduleSlots: Array.isArray(enrollment.scheduleSlots)
              ? enrollment.scheduleSlots
              : offering?.scheduleSlots || [],
            schedule: enrollment.schedule || offering?.schedule || '',
            room: enrollment.room || offering?.room || '',
            instructor: formatInstructorName(offering?.instructor, enrollment.instructor),
          }
        })
        .sort((a, b) => String(a.subjectCode || '').localeCompare(String(b.subjectCode || ''))),
    [data, submittedEnrollments]
  )

  const totalUnits = useMemo(
    () => activeEnrollments.reduce((sum, e) => sum + Number(e.units || 0), 0),
    [activeEnrollments]
  )
  const activePaymentAssessment = paymentAssessment || data?.paymentAssessment || null
  const activePaymentPlanKey =
    paymentPlanKey || activePaymentAssessment?.selectedPlan?.id || ''
  const isRegularScheduling = String(data?.profile?.studentType || '').toUpperCase() === 'REGULAR'
  const checklistGatePending =
    data?.profile?.checklistComplete === false ||
    data?.profile?.checklistGradeReviewPending === true
  const requiredBatchSubjects = data?.batchCurriculum || []
  const requiredBatchCodes = requiredBatchSubjects
    .map((item) => normalizeCourseKey(item.subjectCode))
    .filter(Boolean)
  const existingActiveBatchCodes = new Set(
      activeEnrollments.map(normalizeOfferingBatchCode).filter(Boolean)
  )
  const activeOfferings = activeEnrollments
    .map((enrollment) => (data?.offerings || []).find((offering) => offering.id === enrollment.offeringId))
    .filter(Boolean)
  const batchGroups = [...new Set(
    (data?.offerings || []).map(normalizeOfferingBatchCode).filter(Boolean)
  )].map((batchCode) => {
    const allOfferings = (data?.offerings || []).filter(
      (offering) => normalizeOfferingBatchCode(offering) === batchCode
    )
    const offerings = allOfferings.filter((offering) =>
      requiredBatchCodes.includes(normalizeCourseKey(offering.subjectCode))
    )
    const subjectCounts = new Map()
    allOfferings.forEach((offering) => {
      const subjectCode = normalizeCourseKey(offering.subjectCode)
      if (!subjectCode) return
      subjectCounts.set(subjectCode, (subjectCounts.get(subjectCode) || 0) + 1)
    })
    const missingSubjectCodes = requiredBatchCodes.filter((subjectCode) => !subjectCounts.has(subjectCode))
    const duplicateSubjectCodes = requiredBatchCodes.filter(
      (subjectCode) => subjectCounts.get(subjectCode) > 1
    )
    const missingUnitCodes = requiredBatchSubjects
      .filter((subject) => subject.unitsAvailable === false)
      .map((subject) => subject.subjectCode)
    const complete =
      requiredBatchCodes.length > 0 &&
      missingSubjectCodes.length === 0 &&
      duplicateSubjectCodes.length === 0 &&
      missingUnitCodes.length === 0 &&
      existingActiveBatchCodes.size <= 1 &&
      (existingActiveBatchCodes.size === 0 || existingActiveBatchCodes.has(batchCode)) &&
      requiredBatchCodes.every(
        (subjectCode) =>
          offerings.some((offering) => normalizeCourseKey(offering.subjectCode) === subjectCode) &&
          subjectCounts.get(subjectCode) === 1 &&
          allOfferings.find((offering) => normalizeCourseKey(offering.subjectCode) === subjectCode)
            ?.eligibility === 'ELIGIBLE'
      )
    const scheduleConflict = offerings.some((offering) =>
      findStudentScheduleConflict(
        offering,
          [
            ...activeOfferings,
            ...offerings.filter((otherOffering) => otherOffering.id !== offering.id),
          ]
      )
    )
    const units = requiredBatchSubjects.reduce(
      (total, subject) => total + Number(subject.units || 0),
      0
    )
    return {
      batchCode,
      offerings,
      missingSubjectCodes,
      duplicateSubjectCodes,
      missingUnitCodes,
      scheduleConflict,
      ...summarizeBatchSchedule(offerings),
      complete: complete && !scheduleConflict,
      units,
    }
  })
  const filteredBatchGroups = filterBatchGroups(
    batchGroups,
    batchStartPreference,
    batchSaturdayPreference
  )
  const filteredBatchGroupsMissingSubjects = filteredBatchGroups.filter(
    (group) => group.missingSubjectCodes.length > 0
  )
  const selectableBatchGroups = filteredBatchGroups.filter(
    (group) => group.complete && totalUnits + group.units <= 27
  )
  const selectedBatchGroup = batchGroups.find((group) => group.batchCode === selectedBatchCode) || null
  const selectedOfferings = (data?.offerings || []).filter((offering) =>
    selectedIds.includes(offering.id)
  )
  const selectedScheduleConflicts = selectedOfferings
    .map((offering) =>
      findStudentScheduleConflict(
        offering,
        [
          ...activeOfferings,
          ...selectedOfferings.filter((otherOffering) => otherOffering.id !== offering.id),
        ]
      )
    )
    .filter(Boolean)
  const uniqueSelectedConflicts = [
    ...new Map(
      selectedScheduleConflicts.map((conflict) => {
        const codes = [
          conflict.candidateOffering.subjectCode,
          conflict.selectedOffering.subjectCode,
        ].sort()
        return [`${codes.join('__')}__${conflict.day}`, conflict]
      })
    ).values(),
  ]
  const displayedOfferings = visibleOfferings.filter((offering) => {
    const isSelected = selectedIds.includes(offering.id)
    const conflict = findStudentScheduleConflict(
      offering,
      [
        ...activeOfferings,
        ...selectedOfferings.filter((otherOffering) => otherOffering.id !== offering.id),
      ]
    )
    const excludedByFit = conflictsWithScheduleFit(offering, excludeSaturday, excludeSevenAm)
    return (isSelected || !conflict) && (isSelected || !excludedByFit)
  })
  const selectedSubjectUnits = selectedOfferings.reduce(
    (total, offering) => total + Number(offering.units || 0),
    0
  )
  const proposedLoadUnits =
    totalUnits +
    (isRegularScheduling
      ? Number(selectedBatchGroup?.units || 0)
      : selectedSubjectUnits)
  const hasAvailableFitOfferings = visibleOfferings.some(
    (offering) => !conflictsWithScheduleFit(offering, excludeSaturday, excludeSevenAm)
  )

  function toggleOffering(id) {
    if (submitting) return
    if (selectedIds.includes(id)) {
      setSelectedIds((previousIds) => previousIds.filter((item) => item !== id))
      return
    }

    const offering = (data?.offerings || []).find((item) => item.id === id)
    if (!offering) return
    const conflict = findStudentScheduleConflict(offering, [
      ...activeOfferings,
      ...selectedOfferings,
    ])
    if (conflict) {
      showToast(
        `${offering.subjectCode} conflicts with ${conflict.selectedOffering.subjectCode} on ${conflict.day}.`,
        'error'
      )
      return
    }
    if (totalUnits + selectedSubjectUnits + Number(offering.units || 0) > 27) {
      showToast('Your active load cannot exceed 27 units.', 'error')
      return
    }
    setSelectedIds((previousIds) => [...previousIds, id])
  }

  async function handleEnrollSubmit(e) {
    e.preventDefault()
    const requestBody = isRegularScheduling
      ? selectedBatchGroup?.complete
        ? { batchCode: selectedBatchGroup.batchCode }
        : null
      : selectedIds.length > 0
        ? { offeringIds: selectedIds }
        : null
    if (!requestBody) {
      showToast(
        isRegularScheduling
          ? 'Choose a complete batch schedule before submitting.'
          : 'Select at least one class offering first.',
        'error'
      )
      return
    }
    if (checklistGatePending) {
      showToast('Complete the prior-term checklist and wait for School Personnel grade review before enrolling.', 'error')
      return
    }
    if (proposedLoadUnits > 27) {
      showToast('Your active load cannot exceed 27 units.', 'error')
      return
    }
    if (!isRegularScheduling && uniqueSelectedConflicts.length > 0) {
      showToast('Remove or change the conflicting subject selections before submitting.', 'error')
      return
    }
    setSubmitting(true)
    try {
      const result = await apiFetch('/api/students/me/enroll', {
        method: 'POST',
        body: JSON.stringify(requestBody),
      })
      if (result.error) throw new Error(result.error)
      showToast(
        isRegularScheduling
          ? `Submitted batch ${selectedBatchGroup.batchCode} for School Personnel review.`
          : 'Submitted subjects for final School Personnel review.',
        'success'
      )
      setSelectedIds([])
      setSelectedBatchCode('')
      await loadPortal()
      setTab('enrollment')
    } catch (err) {
      showToast(err.message || 'Could not submit enrollment', 'error')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleConfirmDrop() {
    if (!confirmDrop) return
    const target = confirmDrop
    setConfirmDrop(null)
    setDroppingId(target.id)
    try {
      const result = await apiFetch('/api/students/me/drop', {
        method: 'POST',
        body: JSON.stringify({ enrollmentId: target.id }),
      })
      if (result.error) throw new Error(result.error)
      showToast(`Dropped ${target.subjectCode}`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || 'Could not drop subject', 'error')
    } finally {
      setDroppingId('')
    }
  }

  function onRawChange(subjectCode, value) {
    setRawInputs((prev) => ({ ...prev, [subjectCode]: value }))
  }

  async function handleSaveSingleGrade(subjectCode) {
    if (savingCode || savingBatch) return
    const rawVal = String(rawInputs[subjectCode] ?? '').trim()
    const preview = previewGradeFromRaw(rawVal)
    if (!preview.valid) {
      showToast(preview.error || `Enter a valid 0–100 grade for ${subjectCode}`, 'error')
      return
    }

    setSavingCode(subjectCode)
    try {
      const result = await apiFetch('/api/students/me/grades', {
        method: 'POST',
        body: JSON.stringify({ subjectCode, rawGrade: rawVal }),
      })
      if (result.error) throw new Error(result.error)
      showToast(`Saved ${subjectCode} (${preview.gradePoint.toFixed(2)}) — pending School Personnel check`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || `Could not save grade for ${subjectCode}`, 'error')
    } finally {
      setSavingCode('')
    }
  }

  async function handleSaveBatchGrades() {
    if (savingBatch || savingCode) return
    if (dirtyCodes.length === 0) {
      showToast('Type a 0–100 grade on at least one subject first', 'info')
      return
    }
    if (dirtyCodes.length > 15) {
      showToast('Save 15 subjects or fewer at a time', 'error')
      return
    }

    const payload = []
    for (const code of dirtyCodes) {
      const rawVal = String(rawInputs[code] ?? '').trim()
      const preview = previewGradeFromRaw(rawVal)
      if (!preview.valid) {
        showToast(`${code}: ${preview.error || 'Invalid 0–100 score'}`, 'error')
        return
      }
      payload.push({ subjectCode: code, rawGrade: rawVal })
    }

    setSavingBatch(true)
    try {
      const result = await apiFetch('/api/students/me/grades', {
        method: 'POST',
        body: JSON.stringify({ grades: payload }),
      })
      if (result.error) throw new Error(result.error)
      showToast(`Saved ${payload.length} subject grade(s) — pending School Personnel check`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || 'Could not save grades', 'error')
    } finally {
      setSavingBatch(false)
    }
  }

  async function handleMarkNotTaken(subjectCode) {
    if (savingCode || savingBatch) return
    setSavingCode(subjectCode)
    try {
      const result = await apiFetch(
        `/api/students/me/checklist/${encodeURIComponent(subjectCode)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ status: 'NOT_TAKEN' }),
        }
      )
      if (result.error) throw new Error(result.error)
      showToast(`${subjectCode} marked Not Taken.`, 'success')
      await loadPortal()
    } catch (err) {
      showToast(err.message || `Could not update ${subjectCode}`, 'error')
    } finally {
      setSavingCode('')
    }
  }

  if (loading) {
    return (
      <div className="playful-page-background min-h-screen p-6 text-sm text-slate-600">
        <div className="mx-auto flex max-w-6xl justify-end">
          <SignOutButton />
        </div>
        <p className="mx-auto mt-4 max-w-6xl">Loading student portal...</p>
      </div>
    )
  }
  if (error) {
    return (
      <div className="playful-page-background min-h-screen p-6">
        <div className="mx-auto flex max-w-6xl items-start justify-between gap-4 rounded-3xl border border-white/80 bg-white/75 p-4 text-sm text-slate-800 shadow-sm backdrop-blur-xl">
          <p>{error}</p>
          <SignOutButton />
        </div>
      </div>
    )
  }

  const { profile, currentPeriod } = data
  const classificationPending =
    profile.classificationStatus !== 'ASSIGNED' ||
    !['REGULAR', 'IRREGULAR'].includes(String(profile.studentType || '').toUpperCase())

  const isApplicantOnboarding =
    profile.isNewApplicant &&
    (profile.documentSubmissionStatus !== 'RECEIVED' || classificationPending)
  const isTransferApplicant = ['TRANSFEREE', 'SHIFTEE'].includes(
    String(profile.applicantType || '').toUpperCase()
  )
  const applicantChecklistAvailable =
    isApplicantOnboarding &&
    isTransferApplicant &&
    profile.documentSubmissionStatus === 'RECEIVED'
  const isIncomingFreshman =
    String(profile.admitType || '').toUpperCase() === 'NEW_ENROLLEE' ||
    (profile.isNewApplicant &&
      String(profile.enrollmentType || '').toUpperCase() === 'NEW' &&
      String(profile.applicantType || '').toUpperCase() === 'FRESHMAN')
  const isRegularGuidedFlow = isRegularScheduling && !isApplicantOnboarding
  const isOfficiallyEnrolled = data.enrollmentStatus === 'OFFICIALLY_ENROLLED'
  const regularStepState = getRegularEnrollmentStepState(
    data.currentEnrollments,
    data.cashierConfirmation,
    isOfficiallyEnrolled,
    regularStepOneContinued
  )
  const stepTwoLocked = isRegularGuidedFlow && !regularStepState.step2Unlocked
  const stepThreeLocked = isRegularGuidedFlow && !regularStepState.step3Unlocked
  const stepFourLocked = isRegularGuidedFlow && !regularStepState.step4Unlocked
  const showIncomingFreshmanCurriculum =
    isIncomingFreshman &&
    !regularStepState.hasSubmittedEnrollment &&
    !isOfficiallyEnrolled
  const nextStepHint = !regularStepState.step2Unlocked
    ? 'Complete Step 1 and click Next to unlock class enrollment.'
    : !regularStepState.step3Unlocked
      ? 'Submit your class schedule to unlock My enrollment.'
      : !regularStepState.step4Unlocked
        ? 'The payment plan unlocks after School Personnel approves your submitted classes.'
        : ''
  const submittedBatchCodes = [
    ...new Set(submittedSchedule.map(normalizeOfferingBatchCode).filter(Boolean)),
  ]
  const studentTabs = isRegularGuidedFlow
    ? [
        { id: 'checklist', label: 'Step 1 · Curriculum checklist' },
        {
          id: 'enroll',
          label: 'Step 2 · Enroll in classes',
          locked: stepTwoLocked,
          lockHint: 'Complete Step 1 and click Next to unlock.',
        },
        {
          id: 'enrollment',
          label: `Step 3 · My enrollment (${submittedEnrollments.length})`,
          locked: stepThreeLocked,
          lockHint: 'Submit a class schedule to unlock.',
        },
        {
          id: 'payment',
          label: 'Step 4 · Payment plan',
          locked: stepFourLocked,
          lockHint: 'Payment plan unlocks after School Personnel approves your submitted classes.',
        },
      ]
    : [
        { id: 'enroll', label: 'Enroll in classes' },
        { id: 'enrollment', label: `My enrollment (${activeEnrollments.length})` },
        { id: 'checklist', label: 'Curriculum checklist' },
        { id: 'payment', label: 'Payment plan' },
      ]

  return (
    <div className="playful-page-background min-h-screen">
      <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
        {mobileNavigationOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              type="button"
              aria-label="Close student navigation"
              onClick={() => setMobileNavigationOpen(false)}
              className="absolute inset-0 bg-slate-950/40"
            />
            <aside
              id="student-mobile-navigation"
              className="absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-white p-5 shadow-2xl"
            >
              <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-4">
                <div className="flex items-center gap-3">
                  <APSOUniversityLogo className="h-10 w-10" />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Student Portal
                    </p>
                    <p className="text-sm font-semibold text-slate-900">
                      {[profile.firstName, profile.lastName].filter(Boolean).join(' ')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileNavigationOpen(false)}
                  className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  Close
                </button>
              </div>
              <nav aria-label="Student sections" className="mt-5 flex-1 space-y-2">
                {!isApplicantOnboarding && studentTabs.map((studentTab) => (
                  <button
                    key={studentTab.id}
                    type="button"
                    disabled={studentTab.locked}
                    aria-current={tab === studentTab.id ? 'page' : undefined}
                    title={studentTab.locked ? studentTab.lockHint : undefined}
                    onClick={() => {
                      setTab(studentTab.id)
                      setMobileNavigationOpen(false)
                    }}
                    className={`w-full rounded-xl px-4 py-3 text-left text-sm font-semibold ${
                      tab === studentTab.id
                        ? 'bg-soft-gold text-navy-primary'
                        : studentTab.locked
                          ? 'cursor-not-allowed bg-slate-100 text-slate-400'
                          : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {studentTab.label}
                  </button>
                ))}
                {applicantChecklistAvailable && (
                  <button
                    type="button"
                    aria-current={tab === 'checklist' ? 'page' : undefined}
                    onClick={() => {
                      setTab('checklist')
                      setMobileNavigationOpen(false)
                    }}
                    className="w-full rounded-xl bg-slate-50 px-4 py-3 text-left text-sm font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Prior-term checklist
                  </button>
                )}
              </nav>
              <div className="border-t border-slate-200 pt-4">
                <SignOutButton
                  className="flex justify-center"
                  onClick={() => setMobileNavigationOpen(false)}
                />
              </div>
            </aside>
          </div>
        )}
        <div className="rounded-[28px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_34px_rgba(15,23,42,0.06)] ring-1 ring-slate-900/5 backdrop-blur-2xl sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-start gap-3">
              <APSOUniversityLogo className="h-12 w-12" />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">APSO University · Student Portal</p>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900">
                  {[profile.firstName, profile.middleName, profile.lastName].filter(Boolean).join(' ')}
                </h1>
                <p className="mt-0.5 text-sm text-slate-600">
                  {profile.programCode} • Year {profile.yearLevel} •{' '}
                  {classificationPending ? 'Classification pending' : formatStatusLabel(profile.studentType)} ({formatStatusLabel(profile.admitType || profile.applicantType)})
                </p>
                <p className="mt-1.5 text-xs text-slate-500">
                  Enrollment No. <span className="font-mono font-semibold text-slate-800">{profile.enrollmentNumber || 'Pending'}</span> • Deadline{' '}
                  <span className="font-medium text-slate-800">{formatDeadlinePH(profile.enrollmentDeadline)}</span>
                </p>
                {profile.followUpDeadlines?.FORM_137 && (
                  <p className="mt-1 text-xs text-amber-800">
                    Form 137 To Follow deadline:{' '}
                    <span className="font-semibold">{formatDeadlinePH(profile.followUpDeadlines.FORM_137)}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              {profile.email && (
                <div className="rounded-2xl border border-white/80 bg-white/60 px-3.5 py-2 text-xs text-slate-600 backdrop-blur-md">
                  {profile.email}
                </div>
              )}
              <button
                type="button"
                aria-controls="student-mobile-navigation"
                aria-expanded={mobileNavigationOpen}
                aria-label={mobileNavigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
                onClick={() => setMobileNavigationOpen((isOpen) => !isOpen)}
                className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 lg:hidden"
              >
                <span aria-hidden="true" className="flex flex-col gap-1">
                  <span className="h-0.5 w-4 rounded bg-current" />
                  <span className="h-0.5 w-4 rounded bg-current" />
                  <span className="h-0.5 w-4 rounded bg-current" />
                </span>
                {mobileNavigationOpen ? 'Close menu' : 'Menu'}
              </button>
              <SignOutButton
                className="hidden flex-col items-end lg:flex"
              />
            </div>
          </div>

          {!profile.emailVerified && (
            <div role="status" className="mt-4 rounded-2xl border border-white/80 bg-white/60 p-4 text-sm text-slate-800 shadow-sm backdrop-blur-2xl ring-1 ring-slate-900/5">
              <p className="font-semibold">
                {location.state?.verificationSendFailed
                  ? 'Your account was created, but the verification email could not be sent.'
                  : 'Verify your email address to continue with enrollment.'}
              </p>
              <p className="mt-1 text-xs text-slate-600">
                Check {profile.email} for the verification link. Enrollment and appointment requests stay locked until verification is complete.
              </p>
              {profile.pendingEmailChange && (
                <p className="mt-2 text-xs font-medium text-navy-primary">
                  An email change request is pending for {profile.pendingEmailChange}. Check that inbox for the confirmation link; if it does not arrive, try again after the verification cooldown.
                </p>
              )}
              <p className="mt-1 text-xs text-slate-500">
                Once you verify your email, this page will update automatically.
              </p>
              {verificationCheckMessage && (
                <p role="status" className="mt-2 text-xs text-slate-600">
                  {verificationCheckMessage}
                </p>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={verificationCheckBusy}
                  onClick={() => checkEmailVerification(true)}
                  className="rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-xs font-semibold text-navy-primary hover:bg-page-surface disabled:opacity-50"
                >
                  {verificationCheckBusy ? 'Checking...' : 'Check again'}
                </button>
                <button
                  type="button"
                  disabled={verificationBusy || verificationCooldown > 0}
                  onClick={handleResendVerification}
                  className="rounded-full bg-navy-primary px-4 py-2 text-xs font-semibold text-white hover:bg-deep-navy disabled:opacity-50"
                >
                  {verificationBusy
                    ? 'Please wait...'
                    : verificationCooldown > 0
                      ? `Resend available in ${verificationCooldown >= 60
                          ? `${Math.floor(verificationCooldown / 60)}m ${verificationCooldown % 60}s`
                          : `${verificationCooldown}s`}`
                      : `Resend verification link to ${profile.email}`}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsEmailChangeFormOpen((isOpen) => !isOpen)
                    setEmailChangeError('')
                  }}
                  className="rounded-full border border-border-subtle bg-card-surface px-4 py-2 text-xs font-semibold text-navy-primary hover:bg-page-surface"
                >
                  {isEmailChangeFormOpen ? 'Cancel email change' : 'Change Email'}
                </button>
              </div>
              {isEmailChangeFormOpen && (
                <form onSubmit={handleRegistrationEmailChange} className="mt-4 rounded-2xl border border-border-subtle bg-card-surface p-4">
                  <label className="block text-xs font-semibold text-navy-primary" htmlFor="registration-email-change">
                    New email address
                  </label>
                  <input
                    id="registration-email-change"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    value={emailChangeDraft}
                    onChange={(event) => {
                      setEmailChangeDraft(event.target.value)
                      setEmailChangeError('')
                    }}
                    className="mt-2 w-full rounded-xl border border-border-subtle bg-white px-3 py-2 text-sm text-navy-primary outline-none focus-visible:ring-2 focus-visible:ring-soft-gold"
                    aria-invalid={Boolean(emailChangeError)}
                    aria-describedby={emailChangeError ? 'registration-email-change-error' : undefined}
                  />
                  {emailChangeError && (
                    <p id="registration-email-change-error" role="alert" className="mt-2 text-xs font-medium text-red-700">
                      {emailChangeError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={emailChangeBusy || verificationCooldown > 0 || !emailChangeDraft.trim()}
                    className="mt-3 rounded-full bg-soft-gold px-4 py-2 text-xs font-bold text-navy-primary hover:brightness-95 disabled:opacity-50"
                  >
                    {emailChangeBusy
                      ? 'Sending confirmation...'
                      : verificationCooldown > 0
                        ? `Available in ${verificationCooldown >= 60
                            ? `${Math.floor(verificationCooldown / 60)}m ${verificationCooldown % 60}s`
                            : `${verificationCooldown}s`}`
                        : 'Send confirmation link'}
                  </button>
                </form>
              )}
            </div>
          )}

          {profile.emailVerified && classificationPending && (
            <div role="status" className="mt-4 rounded-2xl border border-white/80 bg-white/55 p-4 text-sm text-slate-800 shadow-sm backdrop-blur-xl ring-1 ring-slate-900/5">
              <p className="font-semibold">Academic classification is pending School Personnel review.</p>
              <p className="mt-1 text-xs text-slate-600">
                Class enrollment will be available after your application or submitted credentials have been reviewed.
              </p>
            </div>
          )}

          {profile.emailVerified && !classificationPending && checklistGatePending && (
            <div role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
              <p className="font-semibold">Complete your prior-term checklist before scheduling.</p>
              <p className="mt-1 text-xs">
                Mark each prior subject Not Taken or report its grade. Unverified grades do not count as credit or satisfy prerequisites; School Personnel must review reported grades before scheduling unlocks.
              </p>
              <button
                type="button"
                onClick={() => setTab('checklist')}
                className="mt-3 rounded-full border border-amber-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                Open curriculum checklist
              </button>
            </div>
          )}

          {profile.emailVerified && <div className="mt-4 rounded-2xl border border-white/80 bg-white/55 px-4 py-2.5 text-xs text-slate-700 backdrop-blur-md">
            {currentPeriod ? (
              <>
                Active Period: <strong className="text-slate-900">{currentPeriod.label}</strong> •{' '}
                {currentPeriod.enrollmentOpen ? (
                  <span className="font-medium text-navy-primary">Enrollment open</span>
                ) : (
                  <span className="font-medium text-slate-500">Enrollment closed</span>
                )}
              </>
            ) : (
              <span className="text-slate-500">No active academic period set</span>
            )}
          </div>}

          {profile.emailVerified && data.cashierConfirmation?.status === 'READY' && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-emerald-900">Cashier confirmation code</p>
                <p className="mt-1 text-xs text-emerald-800">
                  {data.paymentAssessment?.selectedPlan?.label
                    ? `${data.paymentAssessment.selectedPlan.label} selected. Show this code to the Cashier with your payment.`
                    : 'Show this code to the Cashier for your current-period enrollment.'}
                </p>
                <p className="mt-2 font-mono text-lg font-bold tracking-[0.2em] text-slate-900">
                  {data.cashierConfirmation.code}
                </p>
              </div>
              <button
                type="button"
                onClick={() => handleCopyCashierCode(data.cashierConfirmation.code)}
                className="rounded-full border border-emerald-300 bg-white px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                Copy code
              </button>
            </div>
          )}
          {profile.emailVerified && data.cashierConfirmation?.status === 'PENDING_FACULTY_REVIEW' && (
            <div role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-900">
              Your Cashier confirmation code will be available after School Personnel finishes reviewing all class requests for this period.
            </div>
          )}
          {profile.emailVerified && data.cashierConfirmation?.status === 'PENDING_PAYMENT_PLAN' && (
            <div role="status" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-sm text-amber-900">
              School Personnel has finalized your load. Choose a down-payment option in the Payment plan tab to receive your Cashier code.
            </div>
          )}
          {profile.emailVerified && data.enrollmentStatus === 'OFFICIALLY_ENROLLED' && (
            <div role="status" className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-900">
              <p className="font-semibold">Officially Enrolled — RAF Released at Cashier</p>
              {data.paymentSummary && (
                <p className="mt-1 text-xs">
                  {data.paymentSummary.paymentPlanLabel} · Paid {formatCurrency(data.paymentSummary.amountCents)}
                  {data.paymentSummary.receiptNumber
                    ? ` · OR / Reference ${data.paymentSummary.receiptNumber}`
                    : ''}
                </p>
              )}
            </div>
          )}
        </div>

        {profile.emailVerified && (
          <>
            {isApplicantOnboarding && (
              <FreshmanPhaseOne
                profile={profile}
                showToast={showToast}
                onBooked={loadPortal}
                isEnrollmentOpen={currentPeriod?.enrollmentOpen === true}
                hasCurrentAcademicPeriod={Boolean(currentPeriod)}
                enrollmentStart={currentPeriod?.enrollmentStart || ''}
                enrollmentEnd={currentPeriod?.enrollmentEnd || ''}
              />
            )}
            {(!isApplicantOnboarding || applicantChecklistAvailable) && (
              <>
                <nav aria-label="Student sections" className="hidden flex-wrap gap-2 lg:flex">
                  {!isApplicantOnboarding && (
                    studentTabs.map((studentTab) => (
                      <button
                        key={studentTab.id}
                        type="button"
                        onClick={() => setTab(studentTab.id)}
                        disabled={studentTab.locked}
                        title={studentTab.locked ? studentTab.lockHint : undefined}
                        aria-disabled={studentTab.locked || undefined}
                        className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                          tab === studentTab.id
                            ? 'bg-soft-gold text-navy-primary shadow-sm'
                            : studentTab.locked
                              ? 'cursor-not-allowed border border-slate-200 bg-slate-100/70 text-slate-400'
                              : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                        }`}
                      >
                        {studentTab.label}
                      </button>
                    ))
                  )}
                  {applicantChecklistAvailable && (
                    <button
                      type="button"
                      onClick={() => setTab('checklist')}
                      className={`rounded-full px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                        tab === 'checklist'
                          ? 'bg-soft-gold text-navy-primary shadow-sm'
                          : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                      }`}
                    >
                      Prior-term checklist
                    </button>
                  )}
                </nav>
                {isRegularGuidedFlow && nextStepHint && (
                  <p role="status" className="mt-3 rounded-xl border border-slate-200 bg-white/70 px-3.5 py-2.5 text-xs text-slate-600">
                    {nextStepHint}
                  </p>
                )}

            {!isApplicantOnboarding && tab === 'enroll' && !stepTwoLocked && (
              <form onSubmit={handleEnrollSubmit} className="space-y-4">
                <div className="rounded-[24px] border border-white/85 bg-white/75 p-4 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        {isRegularScheduling ? 'Choose a fixed batch schedule' : 'Choose individual subject offerings'}
                      </h2>
                      <p className="mt-1 text-xs text-slate-600">
                        {isRegularScheduling
                          ? 'A regular batch is submitted as one schedule. Subjects cannot be mixed across batches.'
                          : 'Select eligible subjects from your year level and earlier years in the active semester.'}
                      </p>
                    </div>
                    <p className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      proposedLoadUnits > 27 ? 'bg-red-50 text-red-700' : 'bg-slate-100 text-slate-800'
                    }`}>
                      Load: {isRegularScheduling ? totalUnits + (selectedBatchGroup?.units || 0) : totalUnits + selectedSubjectUnits}/27 units
                    </p>
                  </div>

                  {!isRegularScheduling && (
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                      <div className="inline-flex rounded-full border border-white/80 bg-white/65 p-1 backdrop-blur-xl">
                        <button
                          type="button"
                          onClick={() => setOfferingScope('curriculum')}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                            activeOfferingScope === 'curriculum'
                              ? 'bg-soft-gold text-navy-primary shadow-sm'
                              : 'text-slate-700 hover:text-slate-900'
                          }`}
                        >
                          My curriculum
                        </button>
                        <button
                          type="button"
                          onClick={() => setOfferingScope('all')}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                            activeOfferingScope === 'all'
                              ? 'bg-soft-gold text-navy-primary shadow-sm'
                              : 'text-slate-700 hover:text-slate-900'
                          }`}
                        >
                          All open offerings
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-4 text-xs text-slate-700">
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={excludeSaturday}
                            onChange={(event) => setExcludeSaturday(event.target.checked)}
                            className="h-4 w-4 accent-soft-gold"
                          />
                          Exclude Saturday
                        </label>
                        <label className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={excludeSevenAm}
                            onChange={(event) => setExcludeSevenAm(event.target.checked)}
                            className="h-4 w-4 accent-soft-gold"
                          />
                          Exclude 7:00 AM
                        </label>
                      </div>
                    </div>
                  )}

                  {isRegularScheduling ? (
                    <div className="mt-4">
                      <div className="mb-4 grid gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-800">
                          Time preference
                          <select
                            value={batchStartPreference}
                            disabled={submitting || classificationPending}
                            onChange={(event) => {
                              setBatchStartPreference(event.target.value)
                              setSelectedBatchCode('')
                            }}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                          >
                            <option value="all">All schedules</option>
                            <option value="morning">Early / Morning start (before 12:00 PM)</option>
                            <option value="afternoon">Afternoon start (12:00 PM or later)</option>
                          </select>
                        </label>
                        <label className="flex flex-col gap-1.5 text-sm font-medium text-slate-800">
                          Saturday classes
                          <select
                            value={batchSaturdayPreference}
                            disabled={submitting || classificationPending}
                            onChange={(event) => {
                              setBatchSaturdayPreference(event.target.value)
                              setSelectedBatchCode('')
                            }}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                          >
                            <option value="all">All</option>
                            <option value="without-saturday">No Saturday classes</option>
                            <option value="with-saturday">Has Saturday classes</option>
                          </select>
                        </label>
                      </div>
                      <p className="mb-3 text-xs text-slate-500">
                        Time preferences use each batch’s earliest structured class start. Batches without structured times do not match morning or afternoon filters; Saturday status is derived from schedule slots.
                      </p>
                      <label className="flex max-w-md flex-col gap-1.5 text-sm font-medium text-slate-800">
                        Available batch
                        <select
                          value={selectedBatchCode}
                          disabled={submitting || classificationPending}
                          onChange={(event) => {
                            setSelectedBatchCode(event.target.value)
                            setSelectedIds([])
                          }}
                          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                        >
                          <option value="">Choose a complete batch</option>
                          {filteredBatchGroups.map((group) => (
                            <option
                              key={group.batchCode}
                              value={group.batchCode}
                              disabled={!group.complete || totalUnits + group.units > 27}
                            >
                              Batch {group.batchCode}
                              {' · '}{group.earliestStartLabel}
                              {' · '}{group.hasSaturday ? 'Saturday classes' : 'No Saturday'}
                              {group.missingSubjectCodes.length > 0
                                ? ` — missing: ${group.missingSubjectCodes.join(', ')}`
                                : group.duplicateSubjectCodes.length > 0
                                  ? ` — duplicate subjects: ${group.duplicateSubjectCodes.join(', ')}`
                                  : group.scheduleConflict
                                    ? ' — schedule conflict'
                                    : !group.complete
                                      ? ' — one or more subjects are unavailable'
                                      : ''}
                              {group.complete && totalUnits + group.units > 27 ? ' — exceeds 27-unit limit' : ''}
                            </option>
                          ))}
                        </select>
                      </label>
                      {existingActiveBatchCodes.size === 1 && (
                        <p className="mt-2 text-xs text-slate-600">
                          Your active enrollment is already assigned to batch {[...existingActiveBatchCodes][0]}.
                        </p>
                      )}
                      {requiredBatchCodes.length === 0 ? (
                        <p role="status" className="mt-3 rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-700">
                          {!currentPeriod
                            ? 'An active academic period is not available. Contact the Registrar.'
                            : !data.profile.curriculumAvailable
                              ? 'Your program curriculum is unavailable. Contact the Registrar.'
                              : !data.hasBatchCurriculumPlacements
                                ? `No Year ${profile.yearLevel}, Term ${currentPeriod.semester} subjects are configured in your curriculum. Contact the Registrar.`
                                : 'There are no remaining batch subjects to submit for this term.'}
                        </p>
                      ) : batchGroups.length === 0 ? (
                        <p role="status" className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                          {(data.offerings || []).length > 0
                            ? 'Current-term offerings were returned, but none have a usable section or batch identifier. Contact the Registrar.'
                            : Number(data.periodOfferingCount || 0) > 0
                              ? `${data.periodOfferingCount} offerings exist for this period, but none match your program, year, and semester. Contact the Registrar to check subject codes and curriculum placements.`
                              : 'No offerings are configured for this active academic period. Contact the Registrar.'}
                        </p>
                      ) : filteredBatchGroups.length === 0 ? (
                        <p role="status" className="mt-3 rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-700">
                          No batches match these schedule filters. Adjust the time or Saturday preference to see more sections.
                        </p>
                      ) : selectableBatchGroups.length === 0 ? (
                        <div role="status" className="mt-3 space-y-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                          <p>No complete batch can be selected. Review the blockers below or contact the Registrar.</p>
                          {filteredBatchGroupsMissingSubjects.length > 0 && (
                            <ul className="list-disc space-y-1 pl-5">
                              {filteredBatchGroupsMissingSubjects.map((group) => (
                                <li key={group.batchCode}>
                                  Batch {group.batchCode} is missing curriculum subjects:{' '}
                                  {group.missingSubjectCodes.join(', ')}.
                                </li>
                              ))}
                            </ul>
                          )}
                          {filteredBatchGroups.some((group) => group.missingUnitCodes.length > 0) && (
                            <p>
                              Catalog unit values are unavailable for:{' '}
                              {[...new Set(filteredBatchGroups.flatMap((group) => group.missingUnitCodes))].join(', ')}.
                              Contact the Registrar before submitting this batch.
                            </p>
                          )}
                          {filteredBatchGroups.some((group) => group.complete && totalUnits + group.units > 27) && (
                            <p>Complete batches exceed the 27-unit limit when added to your active load.</p>
                          )}
                          {filteredBatchGroupsMissingSubjects.length === 0 &&
                            !filteredBatchGroups.some((group) => group.complete) && (
                              <p>Required offerings may be closed, full, blocked by prerequisites, or conflict with another class.</p>
                            )}
                        </div>
                      ) : null}
                      {batchGroups.length > 0 && (
                        <div className="mt-4">
                          <button
                            type="button"
                            aria-expanded={showBatchComparison}
                            aria-controls="regular-batch-comparison"
                            onClick={() => setShowBatchComparison((shown) => !shown)}
                            className="rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
                          >
                            {showBatchComparison ? 'Hide batch comparison' : 'Compare batch schedules'}
                          </button>
                          {showBatchComparison && (
                            <section
                              id="regular-batch-comparison"
                              aria-label="Batch schedule comparison"
                              className="mt-3 rounded-2xl border border-slate-200 bg-slate-50/80 p-3 sm:p-4"
                            >
                              <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
                                <h3 className="text-sm font-semibold text-slate-900">Compare available batches</h3>
                                <p className="text-xs text-slate-500">
                                  Showing {filteredBatchGroups.length} of {batchGroups.length} batches matching your filters
                                </p>
                              </div>
                              {filteredBatchGroups.length === 0 ? (
                                <p className="text-sm text-slate-600">Adjust the filters to compare schedules.</p>
                              ) : (
                                <div className="grid gap-3 lg:grid-cols-2">
                                  {filteredBatchGroups.map((group) => (
                                    <details
                                      key={group.batchCode}
                                      className="min-w-0 rounded-xl border border-slate-200 bg-white"
                                    >
                                      <summary className="cursor-pointer list-none p-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ios-blue">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="font-semibold text-slate-900">Batch {group.batchCode}</span>
                                          <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                            group.complete && totalUnits + group.units <= 27
                                              ? 'bg-emerald-50 text-emerald-700'
                                              : 'bg-amber-50 text-amber-800'
                                          }`}>
                                            {group.complete
                                              ? totalUnits + group.units <= 27 ? 'Ready to select' : 'Over 27-unit limit'
                                              : 'Incomplete or unavailable'}
                                          </span>
                                        </div>
                                        <p className="mt-2 text-xs text-slate-600">
                                          Daily spans: {group.dailySpanLabel}
                                        </p>
                                        <p className="mt-1 text-xs text-slate-500">
                                          {group.hasSaturday ? 'Has Saturday classes' : 'No Saturday classes'}
                                          {' · '}{group.units} units
                                        </p>
                                        <p className="mt-1 text-xs font-medium text-blue-700">
                                          Expand to compare subject schedules
                                        </p>
                                      </summary>
                                      <div className="overflow-x-auto border-t border-slate-100">
                                        <table className="w-full min-w-[620px] text-left text-xs">
                                          <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                            <tr>
                                              <th className="p-2.5">Subject</th>
                                              <th className="p-2.5">Day / time</th>
                                              <th className="p-2.5">Room</th>
                                              <th className="p-2.5">Instructor</th>
                                              <th className="p-2.5">Units</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100">
                                            {group.offerings.map((offering) => (
                                              <tr key={offering.id}>
                                                <td className="p-2.5">
                                                  <div className="font-semibold text-slate-800">{offering.subjectCode}</div>
                                                  <div className="text-slate-500">{offering.subjectTitle || 'Title unavailable'}</div>
                                                </td>
                                                <td className="p-2.5 text-slate-700">
                                                  {scheduleRows(offering).map((slot) => (
                                                    <div key={slot.key}>{slot.label}</div>
                                                  ))}
                                                </td>
                                                <td className="p-2.5 text-slate-700">{offeringRoomLabel(offering)}</td>
                                                <td className="p-2.5 text-slate-700">{formatInstructorName(offering.instructor) || 'To be announced'}</td>
                                                <td className="p-2.5 text-slate-700">
                                                  {offering.unitsAvailable === false ? 'Unavailable' : offering.units}
                                                </td>
                                              </tr>
                                            ))}
                                          </tbody>
                                        </table>
                                      </div>
                                    </details>
                                  ))}
                                </div>
                              )}
                            </section>
                          )}
                        </div>
                      )}
                      {selectedBatchGroup && (
                        <div className="mt-4 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-blue-50 px-3.5 py-3">
                            <div>
                              <h3 className="text-sm font-semibold text-slate-900">
                                Batch {selectedBatchGroup.batchCode} schedule
                              </h3>
                              <p className="mt-1 text-xs text-slate-600">
                                Daily spans: {selectedBatchGroup.dailySpanLabel}
                              </p>
                            </div>
                            <span className="rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-700">
                              {selectedBatchGroup.hasSaturday ? 'Has Saturday classes' : 'No Saturday classes'}
                            </span>
                          </div>
                          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white/75">
                            <table className="w-full min-w-[760px] text-left text-sm">
                              <thead className="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <tr>
                                  <th className="p-3">Subject</th>
                                  <th className="p-3">Section</th>
                                  <th className="p-3">Day / time</th>
                                  <th className="p-3">Room</th>
                                  <th className="p-3">Instructor</th>
                                  <th className="p-3">Units</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/70">
                                {selectedBatchGroup.offerings.map((offering) => (
                                  <tr key={offering.id}>
                                    <td className="p-3">
                                      <div className="font-semibold text-slate-900">{offering.subjectCode}</div>
                                      <div className="text-xs text-slate-600">{offering.subjectTitle || 'Title unavailable'}</div>
                                    </td>
                                    <td className="p-3">{offering.section}</td>
                                    <td className="p-3">
                                      {scheduleRows(offering).map((slot) => (
                                        <div key={slot.key}>{slot.label}</div>
                                      ))}
                                    </td>
                                    <td className="p-3">{offeringRoomLabel(offering)}</td>
                                    <td className="p-3">{formatInstructorName(offering.instructor) || 'To be announced'}</td>
                                    <td className="p-3">
                                      {offering.unitsAvailable === false ? 'Unavailable' : offering.units}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {uniqueSelectedConflicts.length > 0 && (
                        <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                          <p className="font-semibold">Selected schedules conflict</p>
                          <ul className="mt-1 list-inside list-disc">
                            {uniqueSelectedConflicts.map((conflict, index) => (
                              <li key={`${conflict.candidateOffering.id}-${index}`}>
                                {conflict.candidateOffering.subjectCode} conflicts with {conflict.selectedOffering.subjectCode} on {conflict.day}.
                              </li>
                            ))}
                          </ul>
                          <p className="mt-1 text-xs">Remove or change a selected subject to continue.</p>
                        </div>
                      )}
                      {(excludeSaturday || excludeSevenAm) && !hasAvailableFitOfferings && (
                        <p role="status" className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                          No offerings match these schedule-fit filters. Change your filters to see more options.
                        </p>
                      )}
                      <div className="mt-4 flex flex-wrap gap-2 text-xs text-slate-700">
                        <span className="rounded-full bg-slate-100 px-3 py-1.5">Active load: {totalUnits} units</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1.5">Selected: {selectedSubjectUnits} units</span>
                        <span className="rounded-full bg-slate-100 px-3 py-1.5">Maximum: 27 units</span>
                      </div>
                      <div className="mt-4 overflow-x-auto rounded-[24px] border border-white/85 bg-white/75 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="p-3.5">Pick</th>
                              <th className="p-3.5">Subject</th>
                              <th className="p-3.5">Section</th>
                              <th className="p-3.5">Schedule</th>
                              <th className="p-3.5">Units</th>
                              <th className="p-3.5">Availability</th>
                              <th className="p-3.5">Status / Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {displayedOfferings.length === 0 ? (
                              <tr>
                                <td colSpan={7} className="p-5 text-center text-slate-500">
                                  {visibleOfferings.length === 0
                                    ? 'No class offerings found for this filter.'
                                    : !hasAvailableFitOfferings
                                      ? 'No schedules remain after applying the selected fit filters.'
                                      : 'All remaining schedules conflict with an active or selected class. Remove a conflicting selection to see more.'}
                                </td>
                              </tr>
                            ) : (
                              displayedOfferings.map((offering) => {
                                const eligible = offering.eligibility === 'ELIGIBLE'
                                const checked = selectedIds.includes(offering.id)
                                const conflict = findStudentScheduleConflict(
                                  offering,
                                  [
                                    ...activeOfferings,
                                    ...selectedOfferings.filter((otherOffering) => otherOffering.id !== offering.id),
                                  ]
                                )
                                return (
                                  <tr
                                    key={offering.id}
                                    className={conflict && checked ? 'bg-red-50' : !eligible ? 'bg-white/35 text-slate-400' : 'hover:bg-white/45'}
                                  >
                                    <td className="p-3.5">
                                      <input
                                        type="checkbox"
                                        disabled={
                                          (!eligible && !checked) ||
                                          classificationPending ||
                                          submitting ||
                                          (!checked && totalUnits + selectedSubjectUnits + Number(offering.units || 0) > 27)
                                        }
                                        checked={checked}
                                        onChange={() => toggleOffering(offering.id)}
                                        className="h-4 w-4 rounded accent-soft-gold"
                                      />
                                    </td>
                                    <td className="p-3.5">
                                      <div className="font-semibold text-slate-900">{offering.subjectCode}</div>
                                      <div className="text-xs text-slate-600">{offering.subjectTitle}</div>
                                    </td>
                                    <td className="p-3.5 text-slate-800">{offering.section}</td>
                                    <td className="p-3.5 text-xs text-slate-700">
                                      {offering.scheduleSlots?.length
                                        ? offering.scheduleSlots.map((slot) =>
                                            `${slot.day} ${slot.startTime}–${slot.endTime}`
                                          ).join(' · ')
                                        : offering.schedule || 'To be announced'}
                                    </td>
                                    <td className="p-3.5 text-slate-800">{offering.units}</td>
                                    <td className="p-3.5 text-slate-700">
                                      {offering.enrolledCount}/{offering.maxSlots}
                                    </td>
                                    <td className="p-3.5 text-xs">
                                      {conflict && checked ? (
                                        <span className="font-semibold text-red-700">
                                          Conflicts with {conflict.selectedOffering.subjectCode}
                                        </span>
                                      ) : eligible ? (
                                        <span className="font-medium text-slate-800">Eligible</span>
                                      ) : (
                                        <span className="text-slate-500">{offering.blockReason}</span>
                                      )}
                                    </td>
                                  </tr>
                                )
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      classificationPending ||
                      checklistGatePending ||
                      !currentPeriod?.enrollmentOpen ||
                      proposedLoadUnits > 27 ||
                      (isRegularScheduling
                        ? !selectedBatchGroup?.complete
                        : selectedIds.length === 0 || uniqueSelectedConflicts.length > 0)
                    }
                    className="rounded-full bg-soft-gold px-5 py-2.5 text-sm font-semibold text-navy-primary shadow-sm transition hover:brightness-95 disabled:opacity-45"
                  >
                    {submitting
                      ? 'Submitting...'
                      : isRegularScheduling
                        ? selectedBatchGroup
                          ? `Submit batch ${selectedBatchGroup.batchCode} for School Personnel review`
                          : 'Choose a batch schedule'
                        : `Submit ${selectedIds.length} subject${selectedIds.length === 1 ? '' : 's'} for School Personnel review`}
                  </button>
                </div>
              </form>
            )}

            {!isApplicantOnboarding && tab === 'enrollment' && !stepThreeLocked && (
              <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-semibold text-slate-900">
                    Current Load ({currentPeriod?.label || 'Active Period'})
                  </h2>
                  <span className="rounded-full border border-white/80 bg-white/70 px-3 py-1 text-xs font-semibold text-slate-800">
                    Total Units: {totalUnits}
                  </span>
                </div>

                {submittedEnrollments.length > 0 && (
                  <section className="mb-5 rounded-2xl border border-slate-200 bg-white/75 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">Submitted schedule</h3>
                        <p className="mt-1 text-xs text-slate-600">
                          Show your enrollment number to your Faculty/adviser for class-request review.
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                          Enrollment reference
                        </p>
                        <p className="mt-1 font-mono text-sm font-bold text-slate-900">
                          {profile.enrollmentNumber || 'Pending'}
                        </p>
                      </div>
                    </div>
                    {submittedBatchCodes.length > 0 && (
                      <p className="mt-3 text-xs text-slate-700">
                        Section / batch: <strong>{submittedBatchCodes.join(', ')}</strong>
                      </p>
                    )}
                    <div className="mt-3 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="p-2">Subject</th>
                            <th className="p-2">Units</th>
                            <th className="p-2">Schedule</th>
                            <th className="p-2">Room</th>
                            <th className="p-2">Instructor</th>
                            <th className="p-2">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70">
                          {submittedSchedule.map((enrollment) => (
                            <tr key={enrollment.id}>
                              <td className="p-2">
                                <span className="font-semibold text-slate-900">{enrollment.subjectCode}</span>
                                <span className="mt-0.5 block text-slate-600">
                                  {enrollment.subjectTitle || enrollment.subjectCode}
                                </span>
                              </td>
                              <td className="p-2">{enrollment.units ?? '—'}</td>
                              <td className="p-2">
                                {scheduleRows(enrollment).map((slot) => (
                                  <span key={slot.key} className="block whitespace-nowrap">
                                    {slot.label}
                                  </span>
                                ))}
                              </td>
                              <td className="p-2">{offeringRoomLabel(enrollment)}</td>
                              <td className="p-2">{enrollment.instructor || 'To be announced'}</td>
                              <td className="p-2">{formatStatusLabel(enrollment.status)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {activeEnrollments.length === 0 && rejectedEnrollments.length === 0 ? (
                  <p className="text-sm text-slate-500">No subjects submitted yet for this period.</p>
                ) : activeEnrollments.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="p-3">Subject</th>
                          <th className="p-3">Section</th>
                          <th className="p-3">Units</th>
                          <th className="p-3">Status</th>
                          <th className="p-3">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60">
                        {activeEnrollments.map((enr) => (
                          <tr key={enr.id} className="hover:bg-white/45">
                            <td className="p-3">
                              <div className="font-semibold text-slate-900">{enr.subjectCode}</div>
                              <div className="text-xs text-slate-600">{enr.subjectTitle}</div>
                            </td>
                            <td className="p-3 text-slate-800">{enr.section}</td>
                            <td className="p-3 text-slate-800">{enr.units}</td>
                            <td className="p-3">
                              <span className="rounded-full border border-slate-200/80 bg-white/70 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                                {formatStatusLabel(enr.status)}
                              </span>
                            </td>
                            <td className="p-3">
                              {enr.status === 'PENDING_FACULTY_CHECK' && (
                                <button
                                  type="button"
                                  disabled={droppingId === enr.id}
                                  onClick={() => setConfirmDrop(enr)}
                                  className="rounded-full border border-slate-300/80 bg-white/75 px-3 py-1 text-xs font-medium text-slate-800 transition hover:bg-white disabled:opacity-50"
                                >
                                  {droppingId === enr.id ? 'Dropping...' : 'Drop'}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : null}
                {rejectedEnrollments.length > 0 && (
                  <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50/75 p-4">
                    <h3 className="text-sm font-semibold text-amber-900">Requests needing changes</h3>
                    <ul className="mt-2 space-y-2 text-xs text-amber-900">
                      {rejectedEnrollments.map((enrollment) => (
                        <li key={enrollment.id}>
                          <strong>{enrollment.subjectCode} · {enrollment.section}:</strong>{' '}
                          {enrollment.facultyReviewNotes || 'School Personnel requested a different offering.'}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-xs text-amber-800">
                      Select a replacement offering from Enroll in Classes and submit it for review.
                    </p>
                  </div>
                )}
              </div>
            )}

            {!isApplicantOnboarding && tab === 'payment' && !stepFourLocked && (
              <section className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_10px_30px_rgba(15,23,42,0.05)] backdrop-blur-2xl sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">Tuition assessment and payment plan</h2>
                    <p className="mt-1 text-sm text-slate-600">
                      Choose a down-payment option after School Personnel has finalized your approved class load.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadPaymentAssessment}
                    disabled={paymentLoading || paymentSaving || !profile.emailVerified}
                    className="rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {paymentLoading ? 'Loading assessment...' : 'Refresh assessment'}
                  </button>
                </div>

                {paymentError && (
                  <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
                    {paymentError}
                  </p>
                )}

                {activePaymentAssessment ? (
                  <>
                    <div className="mt-5 grid gap-3 sm:grid-cols-3">
                      <div className="rounded-2xl bg-white/80 p-4">
                        <p className="text-xs text-slate-500">Approved units</p>
                        <p className="mt-1 text-lg font-semibold text-slate-900">{activePaymentAssessment.units}</p>
                      </div>
                      <div className="rounded-2xl bg-white/80 p-4">
                        <p className="text-xs text-slate-500">Tuition and fixed fees</p>
                        <p className="mt-1 text-lg font-semibold text-slate-900">
                          {formatCurrency(activePaymentAssessment.totalCents)}
                        </p>
                      </div>
                      <div className="rounded-2xl bg-white/80 p-4">
                        <p className="text-xs text-slate-500">Period</p>
                        <p className="mt-1 text-sm font-semibold text-slate-900">
                          {activePaymentAssessment.periodLabel}
                        </p>
                      </div>
                    </div>
                    <div className="mt-5 grid gap-3 md:grid-cols-2">
                      {activePaymentAssessment.paymentOptions?.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          disabled={paymentSaving || data.cashierConfirmation?.status === 'PAID'}
                          onClick={() => setPaymentPlanKey(option.id)}
                          aria-pressed={activePaymentPlanKey === option.id}
                          className={`rounded-2xl border p-4 text-left transition disabled:opacity-60 ${
                            activePaymentPlanKey === option.id
                              ? 'border-ios-blue bg-blue-50 ring-2 ring-blue-100'
                              : 'border-slate-200 bg-white/75 hover:bg-white'
                          }`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">{option.label}</span>
                            <span className="text-xs font-medium text-slate-500">{option.percentage}% down</span>
                          </span>
                          <span className="mt-3 block text-xl font-bold text-slate-900">
                            {formatCurrency(option.downPaymentCents)}
                          </span>
                          <span className="mt-1 block text-xs text-slate-600">
                            Remaining assessed balance: {formatCurrency(option.remainingCents)}
                          </span>
                        </button>
                      ))}
                    </div>
                    <label className="mt-4 flex max-w-md flex-col gap-1.5 text-sm font-medium text-slate-800">
                      How will you pay?
                      <select
                        value={paymentMethod}
                        disabled={paymentSaving || data.cashierConfirmation?.status === 'PAID'}
                        onChange={(event) => setPaymentMethod(event.target.value)}
                        className="rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-slate-900 outline-none focus:border-navy-primary focus:ring-2 focus:ring-soft-gold/60 disabled:opacity-60"
                      >
                        <option value="CASH">Cash / Over-the-Counter</option>
                        <option value="EWALLET">E-Wallet</option>
                        <option value="BANK_TRANSFER">Bank Transfer</option>
                        <option value="CHECK">Check</option>
                      </select>
                    </label>
                    {data.paymentSummary ? (
                      <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
                        Settled by Cashier: <strong>
                          {data.paymentSummary.cashierSelectedPlan?.label || data.paymentSummary.paymentPlanLabel}
                        </strong>.
                      </p>
                    ) : activePaymentAssessment.selectedPlan && (
                      <p role="status" className="mt-4 rounded-xl bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900">
                        Saved plan: <strong>{activePaymentAssessment.selectedPlan.label}</strong>.
                        Payment method: <strong>{paymentMethod === 'EWALLET' ? 'E-Wallet' : paymentMethod === 'BANK_TRANSFER' ? 'Bank Transfer' : paymentMethod === 'CHECK' ? 'Check' : 'Cash / Over-the-Counter'}</strong>.
                        Your Cashier code is <strong className="font-mono tracking-widest">{data.cashierConfirmation?.code || 'being prepared'}</strong>.
                      </p>
                    )}
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-slate-600">
                        The selected down payment must be received by the Cashier before your RAF is issued.
                      </p>
                      <button
                        type="button"
                        disabled={
                          paymentSaving ||
                          paymentLoading ||
                          !activePaymentPlanKey ||
                          data.cashierConfirmation?.status === 'PAID'
                        }
                        onClick={savePaymentPlan}
                        className="rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
                      >
                        {paymentSaving ? 'Saving...' : 'Save payment plan'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="mt-5 rounded-2xl bg-white/80 p-4 text-sm text-slate-600">
                    {finalizedEnrollments.length === 0
                      ? 'A payment assessment will appear after at least one class is approved by School Personnel.'
                      : 'Load your assessment after School Personnel has completed review of all class requests.'}
                  </div>
                )}
              </section>
            )}

            {((!isApplicantOnboarding && tab === 'checklist') || applicantChecklistAvailable) &&
              isRegularGuidedFlow &&
              showIncomingFreshmanCurriculum && (
                <section className="rounded-[24px] border border-white/85 bg-white/75 p-5 shadow-[0_8px_26px_rgba(15,23,42,0.04)] backdrop-blur-2xl">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Incoming curriculum
                      </p>
                      <h2 className="mt-1 text-base font-semibold text-slate-900">
                        Year {profile.yearLevel} · Semester {currentPeriod?.semester || '—'}
                      </h2>
                      <p className="mt-1 max-w-2xl text-sm text-slate-600">
                        As a new enrollee, you have no prior-term grades to report. Review the subjects planned for your first term below.
                      </p>
                    </div>
                    <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                      {requiredBatchSubjects.reduce((sum, item) => sum + Number(item.units || 0), 0)} curriculum units
                    </span>
                  </div>
                  {requiredBatchSubjects.length > 0 ? (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200/70 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          <tr>
                            <th className="p-2.5">Subject code</th>
                            <th className="p-2.5">Subject title</th>
                            <th className="p-2.5">Units</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60">
                          {requiredBatchSubjects.map((item) => (
                            <tr key={item.subjectCode}>
                              <td className="p-2.5 font-semibold text-slate-900">{item.subjectCode}</td>
                              <td className="p-2.5 text-slate-700">{item.subjectTitle || item.subjectCode}</td>
                              <td className="p-2.5 text-slate-700">
                                {item.unitsAvailable === false ? 'Not configured' : item.units}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p role="status" className="mt-4 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900">
                      No curriculum subjects are configured for this term. Contact School Personnel before scheduling.
                    </p>
                  )}
                </section>
              )}
            {!isApplicantOnboarding &&
              tab === 'checklist' &&
              isRegularGuidedFlow &&
              isOfficiallyEnrolled &&
              submittedSchedule.length > 0 && (
                <section className="rounded-[24px] border border-emerald-200 bg-emerald-50/70 p-5">
                  <h2 className="text-sm font-semibold text-emerald-950">
                    Finalized current-term curriculum
                  </h2>
                  <p className="mt-1 text-xs text-emerald-900">
                    Your cashier-approved classes are available here for reference.
                  </p>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-emerald-200 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                        <tr>
                          <th className="p-2">Subject</th>
                          <th className="p-2">Units</th>
                          <th className="p-2">Section</th>
                          <th className="p-2">Schedule</th>
                          <th className="p-2">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-emerald-200/70">
                        {submittedSchedule.map((enrollment) => (
                          <tr key={enrollment.id}>
                            <td className="p-2">
                              <span className="font-semibold text-slate-900">
                                {enrollment.subjectCode}
                              </span>
                              <span className="mt-0.5 block text-slate-700">
                                {enrollment.subjectTitle || enrollment.subjectCode}
                              </span>
                            </td>
                            <td className="p-2">{enrollment.units ?? '—'}</td>
                            <td className="p-2">{normalizeOfferingBatchCode(enrollment) || '—'}</td>
                            <td className="p-2">
                              {scheduleRows(enrollment).map((slot) => (
                                <span key={slot.key} className="block whitespace-nowrap">
                                  {slot.label}
                                </span>
                              ))}
                            </td>
                            <td className="p-2">{formatStatusLabel(enrollment.status)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            {((!isApplicantOnboarding && tab === 'checklist') || applicantChecklistAvailable) &&
              !(isRegularGuidedFlow && showIncomingFreshmanCurriculum) && (
              <div className="space-y-4">
                {applicantChecklistAvailable && profile.documentStatuses?.FORM_137 !== 'RECEIVED' && (
                  <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900">
                    You can complete this checklist while Form 137 is To Follow. School Personnel must record Form 137 as received before assigning your academic classification.
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-white/85 bg-white/75 p-4 text-xs text-slate-700 backdrop-blur-2xl">
                  <div>
                    Enter a raw grade (<strong className="text-slate-900">0–100</strong>) to preview the{' '}
                    <strong className="text-slate-900">1.00–5.00</strong> grade point. Self-inputted grades stay{' '}
                    <strong className="text-slate-900">not yet verified</strong> until School Personnel confirms them.
                  </div>
                  <button
                    type="button"
                    disabled={savingBatch || dirtyCodes.length === 0}
                    onClick={handleSaveBatchGrades}
                    className="rounded-full bg-soft-gold px-4 py-2 text-xs font-semibold text-navy-primary shadow-sm transition hover:brightness-95 disabled:opacity-40"
                  >
                    {savingBatch ? 'Saving all...' : `Save all changes (${dirtyCodes.length})`}
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {[
                    ['all', 'All subjects'],
                    ['pending', 'Pending'],
                    ['passed', 'Passed'],
                    ['unsaved', `Unsaved edits (${dirtyCodes.length})`],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setChecklistFilter(key)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                        checklistFilter === key
                          ? 'bg-soft-gold text-navy-primary'
                          : 'border border-white/80 bg-white/65 text-slate-700 backdrop-blur-xl hover:bg-white/85'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {groupedCurriculum.length === 0 ? (
                  <div className="rounded-[24px] border border-white/85 bg-white/75 p-5 text-sm text-slate-500 backdrop-blur-2xl">
                    {!currentPeriod
                      ? 'The prior-term checklist is unavailable until an active academic period is set.'
                      : !profile.curriculumAvailable
                        ? 'The curriculum for your program is unavailable. Contact School Personnel.'
                        : (data?.curriculum || []).length === 0
                          ? 'There are no prior-term subjects to report. School Personnel can continue your classification review.'
                          : 'No subjects match this filter.'}
                  </div>
                ) : (
                  groupedCurriculum.map(([groupTitle, items]) => (
                    <div
                      key={groupTitle}
                      className="rounded-[24px] border border-white/85 bg-white/75 p-4 shadow-[0_8px_26px_rgba(15,23,42,0.04)] backdrop-blur-2xl sm:p-5"
                    >
                      <h3 className="mb-3 text-sm font-semibold text-slate-900">{groupTitle}</h3>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200/70 bg-white/50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="p-2.5">Subject</th>
                              <th className="p-2.5">Status</th>
                              <th className="p-2.5">Raw (0–100)</th>
                              <th className="p-2.5">Auto Grade</th>
                              <th className="p-2.5">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {items.map((item) => {
                              const code = item.subjectCode
                              const isVerified = item.verificationStatus === 'VERIFIED'
                              const draftRaw = rawInputs[code] ?? ''
                              const preview = previewGradeFromRaw(draftRaw)
                              const isDirty =
                                !isVerified &&
                                String(draftRaw).trim() !== '' &&
                                String(draftRaw).trim() !== String(savedRawMap[code] ?? '').trim()

                              const displayGrade = item.checklistStatus === 'NOT_TAKEN'
                                ? 'Not Taken'
                                : preview.valid
                                ? preview.gradePoint.toFixed(2)
                                : item.grade !== null && item.grade !== undefined
                                  ? Number(item.grade).toFixed(2)
                                  : '—'

                              return (
                                <tr key={code} className={isDirty ? 'bg-white/70' : 'hover:bg-white/40'}>
                                  <td className="p-2.5">
                                    <div className="font-semibold text-slate-900">{code}</div>
                                    <div className="text-xs text-slate-600">{item.subjectTitle}</div>
                                  </td>
                                  <td className="p-2.5 text-xs">
                                    <span className="font-medium text-slate-800">{formatStatusLabel(item.status)}</span>
                                    {item.verificationStatus === 'UNVERIFIED' && (
                                      <span className="ml-1.5 rounded-full border border-slate-200 bg-white/80 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                        Not yet verified
                                      </span>
                                    )}
                                    {isVerified && (
                                      <span className="ml-1.5 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-white">
                                        Verified
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2.5">
                                    <input
                                      type="number"
                                      inputMode="decimal"
                                      min="0"
                                      max="100"
                                      step="0.01"
                                      placeholder="0–100"
                                      disabled={isVerified || savingCode === code || savingBatch}
                                      value={draftRaw}
                                      onChange={(e) => onRawChange(code, e.target.value)}
                                      className="w-24 rounded-xl border border-slate-300/80 bg-white/80 px-2.5 py-1 text-xs text-slate-900 disabled:bg-slate-100/70"
                                    />
                                    {!isVerified && (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {QUICK_SCORES.map((q) => (
                                          <button
                                            key={q}
                                            type="button"
                                            disabled={savingCode === code || savingBatch}
                                            onClick={() => onRawChange(code, String(q))}
                                            className="rounded-full border border-white/80 bg-white/70 px-2 py-0.5 text-[10px] text-slate-600 transition hover:bg-white disabled:opacity-40"
                                          >
                                            {q}
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                    {preview.error && (
                                      <div className="mt-1 text-[11px] font-medium text-slate-800">
                                        {preview.error}
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-xs">
                                    <span className="inline-block rounded-full border border-white/80 bg-white/75 px-2.5 py-1 font-semibold text-slate-900">
                                      {displayGrade}
                                    </span>
                                    {isDirty && (
                                      <div className="mt-1 text-[11px] font-medium text-navy-primary">
                                        Unsaved
                                      </div>
                                    )}
                                  </td>
                                  <td className="p-2.5">
                                    <div className="flex flex-wrap gap-1.5">
                                      {!isVerified && (
                                        <button
                                          type="button"
                                          disabled={savingCode === code || savingBatch || !preview.valid}
                                          onClick={() => handleSaveSingleGrade(code)}
                                          className="rounded-full bg-slate-900 px-3 py-1 text-xs font-medium text-white transition hover:bg-slate-800 disabled:opacity-40"
                                        >
                                          {savingCode === code ? 'Saving...' : 'Save'}
                                        </button>
                                      )}
                                      {!isVerified && item.status !== 'PASSED' && (
                                        <button
                                          type="button"
                                          disabled={
                                            savingCode === code ||
                                            savingBatch ||
                                            isDirty
                                          }
                                          onClick={() =>
                                            setConfirmNotTaken({
                                              subjectCode: code,
                                              replacingGrade: item.checklistStatus === 'GRADE_REPORTED',
                                            })
                                          }
                                          className="rounded-full border border-slate-300/80 bg-white/75 px-2.5 py-1 text-xs text-slate-700 transition hover:bg-white disabled:opacity-50"
                                        >
                                          {savingCode === code
                                            ? 'Saving...'
                                            : item.checklistStatus === 'NOT_TAKEN'
                                              ? 'Not Taken'
                                              : 'Mark Not Taken'}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
            {isRegularGuidedFlow && tab === 'checklist' && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] border border-white/85 bg-white/75 p-4 shadow-sm backdrop-blur-2xl">
                <div>
                  <p className="text-sm font-semibold text-slate-900">Step 1 complete?</p>
                  <p className="mt-1 text-xs text-slate-600">
                    {checklistGatePending
                      ? 'Finish the prior-term checklist and wait for School Personnel grade review before continuing.'
                      : 'Continue to class enrollment when you are ready.'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={checklistGatePending || savingBatch || dirtyCodes.length > 0}
                  onClick={() => {
                    setRegularStepOneContinued(true)
                    setTab('enroll')
                  }}
                  className="rounded-full bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next: Enroll in classes
                </button>
              </div>
            )}
              </>
            )}
          </>
        )}

        {confirmDrop && (
          <ConfirmDialog
            title="Drop subject"
            message={`Remove ${confirmDrop.subjectCode} (${confirmDrop.section}) from your current enrollment submission?`}
            confirmLabel="Drop subject"
            danger
            onConfirm={handleConfirmDrop}
            onCancel={() => setConfirmDrop(null)}
          />
        )}
        {confirmNotTaken && (
          <ConfirmDialog
            title="Mark subject Not Taken?"
            message={
              confirmNotTaken.replacingGrade
                ? `This replaces your unverified grade entry for ${confirmNotTaken.subjectCode}. You can enter a grade again later.`
                : `${confirmNotTaken.subjectCode} will be recorded as Not Taken on your checklist.`
            }
            confirmLabel="Mark Not Taken"
            onConfirm={async () => {
              const { subjectCode } = confirmNotTaken
              setConfirmNotTaken(null)
              await handleMarkNotTaken(subjectCode)
            }}
            onCancel={() => setConfirmNotTaken(null)}
          />
        )}
      </div>
    </div>
  )
}
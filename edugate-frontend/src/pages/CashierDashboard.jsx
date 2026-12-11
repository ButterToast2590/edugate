import { useState } from 'react'
import { apiFetch } from '../api'
import { formatStatusLabel } from '../utils/displayLabels'
import APSOUniversityLogo from '../components/APSOUniversityLogo'
import ConfirmDialog from '../components/ConfirmDialog'
import SignOutButton from '../components/SignOutButton'
import {
  CASHIER_CONFIRMATION_CODE_LENGTH,
  containsControlCharacters,
  getCashierConfirmationCodeError,
} from '../utils/inputValidation'

function formatCurrency(cents) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(cents || 0) / 100)
}

function formatPaymentDate(value) {
  if (!value) return 'Recorded by Cashier'
  const date = value?.toDate
    ? value.toDate()
    : value?._seconds !== undefined
      ? new Date(Number(value._seconds) * 1000)
      : value?.seconds !== undefined
        ? new Date(Number(value.seconds) * 1000)
        : new Date(value)
  return Number.isNaN(date.getTime()) ? 'Recorded by Cashier' : date.toLocaleString('en-PH')
}

export default function CashierDashboard() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false)
  const [code, setCode] = useState('')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [paymentPlanId, setPaymentPlanId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('CASH')
  const [record, setRecord] = useState(null)
  const [searching, setSearching] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [confirmPayment, setConfirmPayment] = useState(false)

  async function lookupStudent(event) {
    event.preventDefault()
    if (searching || processing) return
    const confirmationCode = code.trim().toUpperCase()
    const confirmationCodeError = getCashierConfirmationCodeError(confirmationCode)
    if (confirmationCodeError) {
      setError(confirmationCodeError)
      return
    }

    setSearching(true)
    setError('')
    const result = await apiFetch(
      `/api/cashier/lookup?code=${encodeURIComponent(confirmationCode)}`
    )
    setSearching(false)
    if (result.error) {
      setRecord(null)
      setError(result.error)
      return
    }
    setRecord(result)
    setCode(confirmationCode)
    setReceiptNumber(result.payment?.receiptNumber || '')
    setPaymentPlanId(
      result.payment?.paymentPlanKey || result.assessment?.selectedPlan?.id || 'LOW'
    )
    setPaymentMethod(
      result.payment?.paymentMethod || result.assessment?.paymentMethod || 'CASH'
    )
  }

  async function processPayment() {
    if (!record || !selectedPlan || processing) return
    const normalizedReceiptNumber = receiptNumber.trim()
    if (
      !normalizedReceiptNumber ||
      normalizedReceiptNumber.length > 100 ||
      containsControlCharacters(normalizedReceiptNumber)
    ) {
      setError('Enter a valid receipt or payment reference (1 to 100 characters).')
      return
    }
    setProcessing(true)
    setError('')
    const result = await apiFetch('/api/cashier/payments', {
      method: 'POST',
      body: JSON.stringify({
        code: record.confirmationCode,
        receiptNumber: normalizedReceiptNumber,
        planId: selectedPlan.id,
        paymentMethod,
        amountCents: selectedPlan.downPaymentCents,
      }),
    })
    setProcessing(false)
    setConfirmPayment(false)
    if (result.error) {
      setError(result.error)
      return
    }
    setRecord((current) =>
      current
        ? {
            ...current,
            status: result.status,
            payment: result.payment,
            raf: result.raf,
          }
        : current
    )
  }

  const cashierPaymentOptions = (record?.cashierPaymentOptions || []).filter(Boolean)
  const studentSelectedPlan = record?.assessment?.selectedPlan
  const selectedPlan =
    cashierPaymentOptions.find((option) => option.id === paymentPlanId) || studentSelectedPlan

  return (
    <main className="playful-page-background min-h-screen px-4 py-8 text-ink sm:px-6">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-3">
            <APSOUniversityLogo className="h-12 w-12" />
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
              <h1 className="text-2xl font-bold">Cashier Portal</h1>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-controls="cashier-mobile-navigation"
              aria-expanded={mobileNavigationOpen}
              aria-label={mobileNavigationOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileNavigationOpen((isOpen) => !isOpen)}
              className="flex items-center gap-2 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-surface lg:hidden"
            >
              <span aria-hidden="true" className="flex flex-col gap-1">
                <span className="h-0.5 w-4 rounded bg-current" />
                <span className="h-0.5 w-4 rounded bg-current" />
                <span className="h-0.5 w-4 rounded bg-current" />
              </span>
              {mobileNavigationOpen ? 'Close menu' : 'Menu'}
            </button>
            <SignOutButton className="hidden lg:flex" disabled={processing} />
          </div>
        </header>

        {mobileNavigationOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <button
              type="button"
              aria-label="Close Cashier navigation"
              onClick={() => setMobileNavigationOpen(false)}
              className="absolute inset-0 bg-slate-950/40"
            />
            <aside
              id="cashier-mobile-navigation"
              className="absolute inset-y-0 right-0 flex w-80 max-w-[85vw] flex-col bg-white p-5 shadow-2xl"
            >
              <div className="flex-1 space-y-2">
                <a
                  href="#cashier-lookup"
                  onClick={() => setMobileNavigationOpen(false)}
                  className="block rounded-xl bg-surface px-4 py-3 text-sm font-semibold text-ink hover:bg-line/40"
                >
                  Find student payment
                </a>
                {record && (
                  <a
                    href="#cashier-record"
                    onClick={() => setMobileNavigationOpen(false)}
                    className="block rounded-xl bg-surface px-4 py-3 text-sm font-semibold text-ink hover:bg-line/40"
                  >
                    Payment record
                  </a>
                )}
              </div>
              <div className="border-t border-line pt-4">
                <SignOutButton
                  className="flex justify-center"
                  disabled={processing}
                  onClick={() => setMobileNavigationOpen(false)}
                />
              </div>
            </aside>
          </div>
        )}

        <section id="cashier-lookup" className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6 print:hidden">
          <h2 className="text-lg font-semibold">Find student payment</h2>
          <p className="mt-1 text-sm text-muted">
            Enter the code the student received after School Personnel approval and payment-plan selection.
          </p>
          <form onSubmit={lookupStudent} noValidate className="mt-4 flex flex-col gap-3 sm:flex-row">
            <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium">
              Confirmation code
              <input
                type="text"
                autoComplete="off"
                minLength={CASHIER_CONFIRMATION_CODE_LENGTH}
                maxLength={CASHIER_CONFIRMATION_CODE_LENGTH}
                required
                value={code}
                disabled={searching || processing}
                onChange={(event) =>
                  setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                }
                placeholder="12-character code"
                className="rounded-xl border border-line bg-surface px-3.5 py-2.5 font-mono uppercase tracking-widest outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
              />
              <span className="text-xs font-normal text-muted">
                Enter the 12-character code using letters A–Z except I and O, and numbers 2–9.
              </span>
            </label>
            <button
              type="submit"
              disabled={searching || processing}
              className="self-end rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
            >
              {searching ? 'Searching...' : 'Find student'}
            </button>
          </form>

          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              {error}
            </p>
          )}
        </section>

        {record && (
          <div id="cashier-record" className="mt-6 space-y-5">
            <section className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6 print:hidden">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    {record.student.enrollmentNumber || 'Enrollment number pending'}
                  </p>
                  <h2 className="mt-1 text-xl font-bold">{record.student.name}</h2>
                  <p className="mt-1 text-sm text-muted">
                    {record.student.programCode} · Year {record.student.yearLevel} ·{' '}
                    {record.assessment.periodLabel || record.periodKey}
                  </p>
                </div>
                <span className="rounded-full bg-surface px-3 py-1 text-xs font-semibold">
                  {record.status === 'PAID' ? 'PAID' : 'READY FOR PAYMENT'}
                </span>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-4">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Approved units</p>
                  <p className="mt-1 font-semibold">{record.assessment.units}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Total assessment</p>
                  <p className="mt-1 font-semibold">{formatCurrency(record.assessment.totalCents)}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Student-selected plan</p>
                  <p className="mt-1 font-semibold">{studentSelectedPlan?.label || 'Not selected'}</p>
                </div>
              </div>

              <div className="mt-5 rounded-xl border border-line p-4">
              <h3 className="text-sm font-semibold">Itemized assessment</h3>
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-3">
                  <span>Tuition · {record.assessment.units} units × {formatCurrency(record.assessment.tuitionRateCents)}</span>
                  <span className="font-medium">{formatCurrency(record.assessment.tuitionCents)}</span>
                </div>
                {(record.assessment.fixedFees || []).map((fee, index) => (
                  <div key={`${fee.name}-${index}`} className="flex justify-between gap-3">
                    <span>{fee.name}</span>
                    <span className="font-medium">{formatCurrency(fee.amountCents)}</span>
                  </div>
                ))}
                <div className="flex justify-between gap-3 border-t border-line pt-2 font-semibold">
                  <span>Total assessment</span>
                  <span>{formatCurrency(record.assessment.totalCents)}</span>
                </div>
              </div>
              </div>

              <div className="mt-5 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <tr>
                      <th className="p-3">Subject</th>
                      <th className="p-3">Section</th>
                      <th className="p-3">Units</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {(record.assessment.approvedEnrollments || []).map((enrollment) => (
                      <tr key={enrollment.id}>
                        <td className="p-3">
                          <div className="font-semibold">{enrollment.subjectCode}</div>
                          <div className="text-xs text-muted">{enrollment.subjectTitle}</div>
                        </td>
                        <td className="p-3">{enrollment.section || '—'}</td>
                        <td className="p-3">{enrollment.units}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {record.status === 'PAID' && record.raf?.status === 'GENERATED' ? (
              <section className="rounded-card border border-emerald-200 bg-emerald-50 p-5 shadow-sm sm:p-6 print:hidden">
                <h2 className="text-lg font-semibold text-emerald-950">Payment complete · RAF generated</h2>
                <p className="mt-1 text-sm text-emerald-900">
                  Payment reference: {record.payment?.receiptNumber || 'Recorded'}
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  {record.payment?.paymentPlanLabel || record.raf.selectedPlan?.label || 'Payment'} ·{' '}
                  {formatCurrency(record.payment?.amountCents)}
                </p>
                <p className="mt-1 text-xs text-emerald-900">
                  The official RAF is available to view and print from this Cashier portal.
                </p>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="mt-4 rounded-full bg-emerald-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800"
                >
                  View / Print official RAF
                </button>
              </section>
            ) : (
              <section className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6 print:hidden">
                <h2 className="text-lg font-semibold">Process payment</h2>
                <p className="mt-1 text-sm text-muted">
                  Confirm the student&apos;s saved plan and payment method. The exact amount due is recalculated from the assessment.
                </p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-[#D8CBB4] bg-[#FCFBF8] p-4">
                    <p className="text-xs font-medium text-muted">Student-selected payment plan</p>
                    <p className="mt-1 font-semibold text-navy-primary">{studentSelectedPlan?.label || selectedPlan?.label}</p>
                  </div>
                  <div className="rounded-xl border border-[#D8CBB4] bg-[#FCFBF8] p-4">
                    <p className="text-xs font-medium text-muted">Student-selected payment method</p>
                    <p className="mt-1 font-semibold text-navy-primary">
                      {paymentMethod === 'EWALLET' ? 'E-Wallet' : paymentMethod === 'BANK_TRANSFER' ? 'Bank Transfer' : paymentMethod === 'CHECK' ? 'Check' : 'Cash / Over-the-Counter'}
                    </p>
                  </div>
                </div>
                <div className="mt-4 rounded-xl bg-surface p-4">
                  <p className="text-sm text-muted">{selectedPlan?.label || 'Choose a plan'}</p>
                  <p className="mt-1 text-3xl font-bold">
                    {formatCurrency(selectedPlan?.downPaymentCents)}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Exact amount due · Remaining assessment: {formatCurrency(selectedPlan?.remainingCents)}
                  </p>
                </div>
                <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium">
                  Official Receipt (OR) / Reference Number
                  <input
                    type="text"
                    minLength={1}
                    maxLength={100}
                    value={receiptNumber}
                    disabled={processing || record.status === 'PAID'}
                    required
                    onChange={(event) => setReceiptNumber(event.target.value)}
                    className="rounded-xl border border-line bg-surface px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                  />
                </label>
                <button
                  type="button"
                  disabled={
                    processing ||
                    record.status !== 'READY' ||
                    !receiptNumber.trim() ||
                    !selectedPlan
                  }
                  onClick={() => setConfirmPayment(true)}
                  className="mt-4 rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
                >
                  {processing ? 'Processing...' : 'Settle payment and release RAF'}
                </button>
              </section>
            )}

            {record.status === 'PAID' && record.raf?.status === 'GENERATED' && (
              <section
                id="raf-print-area"
                className="hidden border border-slate-300 bg-white p-8 text-slate-950 print:block"
              >
                <div className="border-b-2 border-slate-900 pb-4 text-center">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em]">APSO University</p>
                  <h1 className="mt-2 text-xl font-bold">Registration &amp; Assessment Form</h1>
                  <p className="mt-1 text-sm">Official copy · Released by Cashier</p>
                </div>
                <div className="mt-5 grid grid-cols-2 gap-x-8 gap-y-2 text-sm">
                  <p><strong>Student:</strong> {record.raf.studentName}</p>
                  <p><strong>Enrollment No.:</strong> {record.raf.enrollmentNumber || 'Pending'}</p>
                  <p><strong>Program:</strong> {record.raf.programName} ({record.raf.programCode})</p>
                  <p><strong>Year / Type:</strong> Year {record.raf.yearLevel} · {formatStatusLabel(record.raf.studentType)}</p>
                  <p><strong>Academic period:</strong> {record.assessment.periodLabel || record.periodKey}</p>
                  <p><strong>Units:</strong> {record.raf.units}</p>
                </div>
                <table className="mt-6 w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-y border-slate-400">
                      <th className="p-2">Subject</th>
                      <th className="p-2">Section</th>
                      <th className="p-2">Schedule</th>
                      <th className="p-2">Room</th>
                      <th className="p-2">Instructor</th>
                      <th className="p-2 text-right">Units</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(record.raf.approvedEnrollments || []).map((enrollment) => (
                      <tr key={enrollment.id} className="border-b border-slate-200">
                        <td className="p-2">{enrollment.subjectCode} · {enrollment.subjectTitle}</td>
                        <td className="p-2">{enrollment.section}</td>
                        <td className="p-2">{enrollment.schedule || 'To be announced'}</td>
                        <td className="p-2">{enrollment.room || 'To be announced'}</td>
                        <td className="p-2">{enrollment.instructor || 'To be announced'}</td>
                        <td className="p-2 text-right">{enrollment.units}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="mt-5 ml-auto max-w-sm space-y-1 text-sm">
                  <p className="flex justify-between">
                    <span>Tuition · {record.raf.units} units</span>
                    <strong>{formatCurrency(record.assessment.tuitionCents)}</strong>
                  </p>
                  {(record.assessment.fixedFees || []).map((fee, index) => (
                    <p key={`${fee.name}-${index}`} className="flex justify-between">
                      <span>{fee.name}</span>
                      <strong>{formatCurrency(fee.amountCents)}</strong>
                    </p>
                  ))}
                  <p className="flex justify-between"><span>Total assessment</span><strong>{formatCurrency(record.raf.totalCents)}</strong></p>
                  <p className="flex justify-between">
                    <span>{record.payment.paymentPlanLabel || record.raf.selectedPlan?.label || 'Payment'}</span>
                    <strong>{formatCurrency(record.payment.amountCents)}</strong>
                  </p>
                  <p className="flex justify-between"><span>Payment method</span><strong>{record.payment.paymentMethod || '—'}</strong></p>
                  <p className="flex justify-between"><span>OR / Reference</span><strong>{record.payment.receiptNumber}</strong></p>
                  <p className="flex justify-between"><span>Paid at</span><strong>{formatPaymentDate(record.payment.paidAt)}</strong></p>
                  <p className="flex justify-between"><span>Cashier</span><strong>{record.payment.cashierName || 'Cashier'}</strong></p>
                </div>
                <div className="mt-10 grid grid-cols-2 gap-10 text-center text-xs">
                  <p className="border-t border-slate-500 pt-2">Student signature</p>
                  <p className="border-t border-slate-500 pt-2">Cashier / Registrar</p>
                </div>
                <p className="mt-6 text-center text-[10px] text-slate-500">
                  Generated {formatPaymentDate(record.raf.generatedAt)}
                </p>
              </section>
            )}
          </div>
        )}
      </div>

      {confirmPayment && record && selectedPlan && (
        <ConfirmDialog
          title="Confirm payment received?"
          message={`This records ${formatCurrency(selectedPlan.downPaymentCents)} against receipt ${receiptNumber.trim()} and generates the student's RAF. Confirm only after the payment has been received.`}
          confirmLabel={processing ? 'Processing...' : 'Confirm payment'}
          onConfirm={processPayment}
          onCancel={() => {
            if (!processing) setConfirmPayment(false)
          }}
        />
      )}
    </main>
  )
}

import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { signOut } from 'firebase/auth'
import { auth } from '../firebase'
import { apiFetch } from '../api'
import ConfirmDialog from '../components/ConfirmDialog'

function formatCurrency(cents) {
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
  }).format(Number(cents || 0) / 100)
}

export default function CashierDashboard() {
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [receiptNumber, setReceiptNumber] = useState('')
  const [receivedAmount, setReceivedAmount] = useState('')
  const [record, setRecord] = useState(null)
  const [searching, setSearching] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [confirmPayment, setConfirmPayment] = useState(false)

  async function lookupStudent(event) {
    event.preventDefault()
    if (searching || processing) return
    const confirmationCode = code.trim().toUpperCase()
    if (!confirmationCode) {
      setError('Enter the student’s Cashier confirmation code.')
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
    setReceivedAmount(
      Number.isSafeInteger(result.assessment?.selectedPlan?.downPaymentCents)
        ? (result.assessment.selectedPlan.downPaymentCents / 100).toFixed(2)
        : ''
    )
  }

  async function processPayment() {
    if (!record || processing) return
    const amountCents = Math.round(Number(receivedAmount) * 100)
    if (!Number.isSafeInteger(amountCents) || amountCents < 1) {
      setError('Enter the amount received in dollars and cents.')
      return
    }
    setProcessing(true)
    setError('')
    const result = await apiFetch('/api/cashier/payments', {
      method: 'POST',
      body: JSON.stringify({
        code: record.confirmationCode,
        receiptNumber,
        amountCents,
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

  async function handleSignOut() {
    await signOut(auth)
    navigate('/login')
  }

  const selectedPlan = record?.assessment?.selectedPlan
  const receivedAmountCents = Math.round(Number(receivedAmount) * 100)
  const paymentAmountMatches =
    Number.isSafeInteger(receivedAmountCents) &&
    receivedAmountCents === selectedPlan?.downPaymentCents

  return (
    <main className="min-h-screen bg-surface px-4 py-8 text-ink sm:px-6">
      <div className="mx-auto max-w-5xl">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">APSO University</p>
            <h1 className="text-2xl font-bold">Cashier Portal</h1>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-surface"
          >
            Sign out
          </button>
        </header>

        <section className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold">Find student payment</h2>
          <p className="mt-1 text-sm text-muted">
            Enter the code the student received after Faculty approval and payment-plan selection.
          </p>
          <form onSubmit={lookupStudent} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <label className="flex flex-1 flex-col gap-1.5 text-sm font-medium">
              Confirmation code
              <input
                type="text"
                autoComplete="off"
                maxLength={12}
                value={code}
                disabled={searching || processing}
                onChange={(event) =>
                  setCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))
                }
                placeholder="12-character code"
                className="rounded-xl border border-line bg-surface px-3.5 py-2.5 font-mono uppercase tracking-widest outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
              />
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
          <div className="mt-6 space-y-5">
            <section className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    {record.student.enrollmentNumber || 'Enrollment number pending'}
                  </p>
                  <h2 className="mt-1 text-xl font-bold">{record.student.name}</h2>
                  <p className="mt-1 text-sm text-muted">
                    {record.student.programCode} · Year {record.student.yearLevel} · {record.periodKey}
                  </p>
                </div>
                <span className="rounded-full bg-surface px-3 py-1 text-xs font-semibold">
                  {record.status === 'PAID' ? 'PAID' : 'READY FOR PAYMENT'}
                </span>
              </div>

              <div className="mt-5 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Approved units</p>
                  <p className="mt-1 font-semibold">{record.assessment.units}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Total assessment</p>
                  <p className="mt-1 font-semibold">{formatCurrency(record.assessment.totalCents)}</p>
                </div>
                <div className="rounded-xl bg-surface p-3">
                  <p className="text-xs text-muted">Selected plan</p>
                  <p className="mt-1 font-semibold">{selectedPlan?.label || 'Not selected'}</p>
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
              <section className="rounded-card border border-emerald-200 bg-emerald-50 p-5 shadow-sm sm:p-6">
                <h2 className="text-lg font-semibold text-emerald-950">Payment complete · RAF generated</h2>
                <p className="mt-1 text-sm text-emerald-900">
                  Payment reference: {record.payment?.receiptNumber || 'Recorded'}
                </p>
                <p className="mt-1 text-sm text-emerald-900">
                  Down payment received: {formatCurrency(record.payment?.amountCents)}
                </p>
                <p className="mt-1 text-xs text-emerald-900">
                  The student can now open and print the RAF from the Student Dashboard.
                </p>
              </section>
            ) : (
              <section className="rounded-card border border-line bg-white p-5 shadow-sm sm:p-6">
                <h2 className="text-lg font-semibold">Record down payment</h2>
                <p className="mt-1 text-sm text-muted">
                  Confirm receipt of the exact selected down-payment amount to complete enrollment and issue the RAF.
                </p>
                <div className="mt-4 rounded-xl bg-surface p-4">
                  <p className="text-sm text-muted">{selectedPlan?.label}</p>
                  <p className="mt-1 text-2xl font-bold">
                    {formatCurrency(selectedPlan?.downPaymentCents)}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    Remaining assessed balance: {formatCurrency(selectedPlan?.remainingCents)}
                  </p>
                </div>
                <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium">
                  Amount received (PHP)
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={receivedAmount}
                    disabled={processing || record.status === 'PAID'}
                    onChange={(event) => setReceivedAmount(event.target.value)}
                    className="rounded-xl border border-line bg-surface px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                  />
                </label>
                <label className="mt-4 flex flex-col gap-1.5 text-sm font-medium">
                  Receipt or payment reference
                  <input
                    type="text"
                    maxLength={100}
                    value={receiptNumber}
                    disabled={processing}
                    onChange={(event) => setReceiptNumber(event.target.value)}
                    className="rounded-xl border border-line bg-surface px-3.5 py-2.5 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60"
                  />
                </label>
                {receivedAmount && selectedPlan && !paymentAmountMatches && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    Enter exactly {formatCurrency(selectedPlan.downPaymentCents)} to match the selected plan.
                  </p>
                )}
                <button
                  type="button"
                  disabled={
                    processing ||
                    record.status !== 'READY' ||
                    !receiptNumber.trim() ||
                    !paymentAmountMatches
                  }
                  onClick={() => setConfirmPayment(true)}
                  className="mt-4 rounded-full bg-ios-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
                >
                  {processing ? 'Processing...' : 'Confirm payment and generate RAF'}
                </button>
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

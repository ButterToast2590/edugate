import { useEffect, useMemo, useState } from 'react'
import { apiFetch } from '../api'
import ConfirmDialog from './ConfirmDialog'
import Drawer from './Drawer'
import PasswordDialog from './PasswordDialog'
import { useToast } from './toastContext'
import shared from 'edugate-shared'
import { normalizeStatus } from '../lib/status'

const {
  HttpError,
  MESSAGES,
  cleanPersonName,
  cleanMobile,
  readFirstName,
  readLastName,
  readMobile,
  readFacultyEmail,
} = shared

const emptyForm = { firstName: '', lastName: '', email: '', contactNumber: '' }
const MAX_APSO_EMAIL_LENGTH = 52
const cashierName = (cashier) =>
  [cashier.firstName, cashier.lastName].filter(Boolean).join(' ') || '(no name yet)'

async function readCashierAccounts() {
  const data = await apiFetch('/api/cashier-accounts')
  if (!Array.isArray(data)) {
    return { cashiers: null, error: data?.error || MESSAGES.misunderstood }
  }
  if (data.some((cashier) => !cashier || typeof cashier.uid !== 'string' || !cashier.uid.trim())) {
    return {
      cashiers: null,
      error: 'A Cashier account has incomplete details. Refresh the page or contact an administrator.',
    }
  }
  return {
    cashiers: data.map((cashier) => ({
      ...cashier,
      status: normalizeStatus(cashier.status),
    })),
    error: '',
  }
}

export default function CashierManagement() {
  const toast = useToast()
  const [cashiers, setCashiers] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [formError, setFormError] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [secret, setSecret] = useState(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')

  async function load() {
    setLoading(true)
    setLoadError('')
    try {
      const result = await readCashierAccounts()
      if (result.cashiers) setCashiers(result.cashiers)
      setLoadError(result.error)
    } catch (error) {
      console.error('Could not load Cashier accounts:', error)
      setLoadError(MESSAGES.misunderstood)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    readCashierAccounts()
      .then((result) => {
        if (!active) return
        if (result.cashiers) setCashiers(result.cashiers)
        setLoadError(result.error)
      })
      .catch((error) => {
        console.error('Could not load Cashier accounts:', error)
        if (active) setLoadError(MESSAGES.misunderstood)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  function openDrawer() {
    if (busy) return
    setForm(emptyForm)
    setFormError('')
    setFieldErrors({})
    setDrawer(true)
  }

  function closeDrawer() {
    if (busy) return
    setDrawer(false)
    setFormError('')
    setFieldErrors({})
  }

  function set(key) {
    return (event) => {
      const rawValue = event.target.value
      const value = ['firstName', 'lastName'].includes(key)
        ? cleanPersonName(rawValue)
        : key === 'contactNumber'
          ? cleanMobile(rawValue)
          : rawValue
      setForm((current) => ({ ...current, [key]: value }))
      setFieldErrors((current) => ({ ...current, [key]: '' }))
      setFormError('')
    }
  }

  function buildPayload() {
    try {
      return {
        body: {
          firstName: readFirstName(form.firstName),
          lastName: readLastName(form.lastName),
          email: readFacultyEmail(form.email),
          contactNumber: readMobile(form.contactNumber),
        },
      }
    } catch (error) {
      if (error instanceof HttpError) {
        return { error: error.message, field: error.field }
      }
      throw error
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    setFormError('')
    setFieldErrors({})

    let result
    try {
      result = buildPayload()
    } catch (error) {
      console.error('Could not validate Cashier account form:', error)
      setFormError(MESSAGES.misunderstood)
      return
    }
    if (result.error) {
      if (result.field) setFieldErrors((current) => ({ ...current, [result.field]: result.error }))
      else setFormError(result.error)
      return
    }

    setBusy(true)
    try {
      const data = await apiFetch('/api/cashier-accounts', {
        method: 'POST',
        body: JSON.stringify(result.body),
      })
      if (data.error) {
        if (data.field) setFieldErrors((current) => ({ ...current, [data.field]: data.error }))
        else setFormError(data.error)
        return
      }
      setSecret({
        name: result.body.firstName + ' ' + result.body.lastName,
        email: result.body.email,
        password: data.temporaryPassword,
      })
      setDrawer(false)
      await load()
    } catch (error) {
      console.error('Could not create Cashier account:', error)
      setFormError(MESSAGES.misunderstood)
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(cashier, active) {
    setBusy(true)
    try {
      const data = await apiFetch('/api/cashier-accounts/' + cashier.uid + '/status', {
        method: 'PATCH',
        body: JSON.stringify({ active }),
      })
      if (data.error) toast.error(data.error)
      else toast.success(cashierName(cashier) + (active ? ' activated.' : ' deactivated.'))
      await load()
    } catch (error) {
      console.error('Could not update Cashier account status:', error)
      toast.error(MESSAGES.misunderstood)
    } finally {
      setBusy(false)
    }
  }

  function toggleStatus(cashier) {
    if (busy) return
    if (cashier.status === 'INACTIVE') {
      changeStatus(cashier, true)
    } else {
      setConfirm(cashier)
    }
  }

  const visibleCashiers = useMemo(() => {
    const query = search.trim().toLowerCase()
    return cashiers.filter((cashier) => {
      const matchesStatus = statusFilter === 'ALL' || cashier.status === statusFilter
      const matchesSearch =
        !query ||
        cashierName(cashier).toLowerCase().includes(query) ||
        cashier.email.toLowerCase().includes(query)
      return matchesStatus && matchesSearch
    })
  }, [cashiers, search, statusFilter])
  const dirty = drawer && JSON.stringify(form) !== JSON.stringify(emptyForm)

  const field =
    'w-full rounded-xl bg-surface px-4 py-3 outline-none focus:ring-2 focus:ring-ios-blue disabled:opacity-60'
  const fieldClass = (key) =>
    field + (fieldErrors[key] ? ' border border-red-500 focus:ring-red-500' : '')
  const label = 'flex flex-col gap-1.5 text-sm font-medium'

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Cashier management</h2>
          <p className="mt-1 text-sm text-muted">
            Provision Cashier logins and manage account access.
          </p>
        </div>
        <button
          type="button"
          onClick={openDrawer}
          disabled={busy}
          className="rounded-full bg-ios-blue px-5 py-2 text-sm font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50"
        >
          Add Cashier
        </button>
      </div>

      {!loading && loadError && (
        <p role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {loadError}{' '}
          <button type="button" onClick={load} disabled={busy} className="font-medium text-ios-blue hover:underline">
            Try again
          </button>
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          className="min-w-0 flex-1 rounded-xl border border-line bg-white px-4 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue"
          placeholder="Search by name or email"
          maxLength={254}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <select
          className="rounded-xl border border-line bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 focus:ring-ios-blue"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="ALL">All</option>
          <option value="ACTIVE">Active only</option>
          <option value="INACTIVE">Inactive only</option>
        </select>
      </div>
      <p className="mt-2 text-sm text-muted">
        Showing {visibleCashiers.length} of {cashiers.length} Cashiers
      </p>

      <div className="mt-3 overflow-x-auto rounded-card border border-line bg-white">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-muted">
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="font-medium">Email</th>
              <th className="font-medium">Contact</th>
              <th className="font-medium">Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visibleCashiers.map((cashier) => {
              const inactive = cashier.status === 'INACTIVE'
              return (
                <tr key={cashier.uid} className={'border-b border-line last:border-0 ' + (inactive ? 'text-muted' : '')}>
                  <td className="px-4 py-3 font-semibold">{cashierName(cashier)}</td>
                  <td>{cashier.email}</td>
                  <td>{cashier.contactNumber || '-'}</td>
                  <td>
                    <span className={'rounded-full px-2.5 py-0.5 text-xs font-medium ' +
                      (inactive ? 'bg-surface text-muted' : 'bg-ios-blue/10 text-ios-blue')}>
                      {inactive ? 'Inactive' : 'Active'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 text-right">
                    <button type="button" disabled={busy} onClick={() => toggleStatus(cashier)} className="text-ios-blue hover:underline disabled:opacity-50">
                      {inactive ? 'Activate' : 'Deactivate'}
                    </button>
                  </td>
                </tr>
              )
            })}
            {loading && <tr><td colSpan="5" className="px-4 py-6 text-muted">Loading...</td></tr>}
            {!loading && !loadError && cashiers.length === 0 && (
              <tr><td colSpan="5" className="px-4 py-6 text-muted">No Cashier accounts yet.</td></tr>
            )}
            {!loading && !loadError && cashiers.length > 0 && visibleCashiers.length === 0 && (
              <tr><td colSpan="5" className="px-4 py-6 text-muted">No Cashiers match your search or filter.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {drawer && (
        <Drawer
          title="Add Cashier"
          description="Create a Cashier account. The temporary password is shown once after saving."
          dirty={dirty}
          busy={busy}
          onClose={closeDrawer}
          footer={({ requestClose }) => (
            <>
              <button type="button" onClick={requestClose} disabled={busy} className="flex-1 rounded-full border border-line py-2.5 font-medium hover:bg-surface disabled:opacity-50">
                Cancel
              </button>
              <button type="submit" form="cashier-form" disabled={busy} className="flex-1 rounded-full bg-ios-blue py-2.5 font-semibold text-white hover:bg-ios-blue-dark disabled:opacity-50">
                {busy ? 'Saving...' : 'Create Cashier'}
              </button>
            </>
          )}
        >
          <form id="cashier-form" noValidate onSubmit={handleSubmit} className="space-y-4">
            {formError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{formError}</p>}
            <label className={label}>
              First name
              <input className={fieldClass('firstName')} value={form.firstName} onChange={set('firstName')} minLength={2} maxLength={50} disabled={busy} required />
              {fieldErrors.firstName && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.firstName}</span>}
            </label>
            <label className={label}>
              Last name
              <input className={fieldClass('lastName')} value={form.lastName} onChange={set('lastName')} minLength={2} maxLength={50} disabled={busy} required />
              {fieldErrors.lastName && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.lastName}</span>}
            </label>
            <label className={label}>
              APSO email
              <input type="email" className={fieldClass('email')} value={form.email} onChange={set('email')} maxLength={MAX_APSO_EMAIL_LENGTH} disabled={busy} required />
              {fieldErrors.email && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.email}</span>}
              <span className="text-xs font-normal text-muted">A temporary password will be shown once after saving.</span>
            </label>
            <label className={label}>
              Contact number (optional)
              <input type="tel" inputMode="numeric" placeholder="e.g. 09171234567" className={fieldClass('contactNumber')} value={form.contactNumber} onChange={set('contactNumber')} minLength={11} maxLength={11} disabled={busy} />
              {fieldErrors.contactNumber && <span role="alert" className="text-sm font-normal text-red-600">{fieldErrors.contactNumber}</span>}
            </label>
          </form>
        </Drawer>
      )}

      {confirm && (
        <ConfirmDialog
          title={'Deactivate ' + cashierName(confirm) + '?'}
          message="They will be signed out and will not be able to access the Cashier portal."
          confirmLabel="Deactivate"
          danger
          onConfirm={() => {
            const cashier = confirm
            setConfirm(null)
            changeStatus(cashier, false)
          }}
          onCancel={() => setConfirm(null)}
        />
      )}

      {secret && (
        <PasswordDialog
          name={secret.name}
          email={secret.email}
          password={secret.password}
          onDone={() => setSecret(null)}
        />
      )}
    </div>
  )
}

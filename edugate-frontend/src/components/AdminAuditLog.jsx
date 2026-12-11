import { useCallback, useEffect, useState } from 'react'
import shared from 'edugate-shared'
import { apiFetch } from '../api'
import { formatAuditSummary, formatStatusLabel } from '../utils/displayLabels'

const PAGE_SIZE = 10
const ROLE_LABELS = {
  admin: 'Admin',
  faculty: 'School Personnel',
  cashier: 'Cashier',
}

function formatTimestamp(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Time unavailable'
  return date.toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })
}

function formatAction(value) {
  return formatStatusLabel(value)
}

function formatTargetType(value) {
  return formatStatusLabel(value)
}

async function requestAuditPage(role, cursor, forceRefresh = false) {
  const query = new URLSearchParams({ limit: String(PAGE_SIZE), role })
  if (cursor) query.set('cursor', cursor)
  return apiFetch(
    '/api/admin/audit-logs?' + query.toString(),
    forceRefresh ? { cache: 'reload' } : undefined
  )
}

export default function AdminAuditLog() {
  const [entries, setEntries] = useState([])
  const [availableRoles, setAvailableRoles] = useState([])
  const [selectedRole, setSelectedRole] = useState('all')
  const [cursorHistory, setCursorHistory] = useState([])
  const [nextCursor, setNextCursor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const applyPageResult = useCallback((result) => {
    if (!result || !Array.isArray(result.items) || !Array.isArray(result.availableRoles)) {
      setEntries([])
      setNextCursor(null)
      setLoadError(result?.error || shared.MESSAGES.misunderstood)
      return
    }

    setEntries(result.items)
    setNextCursor(typeof result.nextCursor === 'string' ? result.nextCursor : null)
    setAvailableRoles(result.availableRoles.filter((role) => ROLE_LABELS[role]))
  }, [])

  async function loadPage(
    role = selectedRole,
    cursor = cursorHistory[cursorHistory.length - 1] || null,
    forceRefresh = false
  ) {
    setLoading(true)
    setLoadError('')

    try {
      const result = await requestAuditPage(role, cursor, forceRefresh)
      applyPageResult(result)
    } catch (error) {
      console.error('Could not load the Admin Audit Log:', error)
      setEntries([])
      setNextCursor(null)
      setLoadError(shared.MESSAGES.misunderstood)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let isCurrent = true

    async function loadInitialPage() {
      try {
        const result = await requestAuditPage('all', null)
        if (isCurrent) applyPageResult(result)
      } catch (error) {
        console.error('Could not load the Admin Audit Log:', error)
        if (isCurrent) {
          setEntries([])
          setNextCursor(null)
          setLoadError(shared.MESSAGES.misunderstood)
        }
      } finally {
        if (isCurrent) setLoading(false)
      }
    }

    loadInitialPage()
    return () => {
      isCurrent = false
    }
  }, [applyPageResult])

  function handleRoleChange(event) {
    const role = event.target.value
    setSelectedRole(role)
    setCursorHistory([])
    loadPage(role, null)
  }

  function handleNextPage() {
    if (!nextCursor || loading) return
    const nextHistory = [...cursorHistory, nextCursor]
    setCursorHistory(nextHistory)
    loadPage(selectedRole, nextCursor)
  }

  function handlePreviousPage() {
    if (cursorHistory.length === 0 || loading) return
    const nextHistory = cursorHistory.slice(0, -1)
    const cursor = nextHistory[nextHistory.length - 1] || null
    setCursorHistory(nextHistory)
    loadPage(selectedRole, cursor)
  }

  const currentCursor = cursorHistory[cursorHistory.length - 1] || null

  return (
    <section>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-ink">Admin Audit Log</h2>
          <p className="mt-1 text-sm text-muted">
            Successful changes made by Admin, School Personnel, and Cashier accounts. Student details and review notes are not included.
          </p>
        </div>
        <div className="flex items-end gap-3">
          <label className="grid gap-1 text-sm font-medium text-ink">
            Role
            <select
              value={selectedRole}
              onChange={handleRoleChange}
              disabled={loading}
              className="rounded-xl border border-line bg-white px-3 py-2 text-sm disabled:opacity-50"
            >
              <option value="all">All roles</option>
              {availableRoles.map((role) => (
                <option key={role} value={role}>{ROLE_LABELS[role]}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => loadPage(selectedRole, currentCursor, true)}
            disabled={loading}
            className="rounded-xl border border-line bg-white px-4 py-2 text-sm font-medium text-ink hover:bg-surface disabled:opacity-50"
          >
            {loading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <p>{loadError}</p>
          <button
            type="button"
            onClick={() => loadPage(selectedRole, currentCursor, true)}
            disabled={loading}
            className="rounded-lg border border-red-300 bg-white px-3 py-1.5 font-medium disabled:opacity-50"
          >
            Try again
          </button>
        </div>
      )}

      <div className="mt-5 overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-surface text-xs uppercase tracking-wide text-muted">
            <tr>
              <th className="px-4 py-3 font-semibold">When</th>
              <th className="px-4 py-3 font-semibold">Staff member</th>
              <th className="px-4 py-3 font-semibold">Role</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              <th className="px-4 py-3 font-semibold">Target</th>
              <th className="px-4 py-3 font-semibold">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {entries.map((entry) => (
              <tr key={entry.id} className="align-top text-ink">
                <td className="whitespace-nowrap px-4 py-3 text-muted">{formatTimestamp(entry.createdAt)}</td>
                <td className="px-4 py-3">{entry.actorEmail || 'Staff account'}</td>
                <td className="px-4 py-3">{ROLE_LABELS[entry.actorRole] || 'Staff'}</td>
                <td className="px-4 py-3">{formatAction(entry.action)}</td>
                <td className="px-4 py-3">
                  <span>{formatTargetType(entry.targetType)}</span>
                </td>
                <td className="max-w-sm px-4 py-3 text-muted">
                  {formatAuditSummary(entry.summary, entry.targetId)}
                </td>
              </tr>
            ))}
            {!loading && !loadError && entries.length === 0 && (
              <tr>
                <td colSpan="6" className="px-4 py-12 text-center text-muted">
                  No Audit Log entries are available yet.
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan="6" className="px-4 py-12 text-center text-muted">Loading Audit Log...</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-muted">
        <button
          type="button"
          onClick={handlePreviousPage}
          disabled={loading || cursorHistory.length === 0}
          className="rounded-xl border border-line bg-white px-4 py-2 font-medium text-ink disabled:opacity-50"
        >
          Previous
        </button>
        <span>Page {cursorHistory.length + 1}</span>
        <button
          type="button"
          onClick={handleNextPage}
          disabled={loading || !nextCursor}
          className="rounded-xl border border-line bg-white px-4 py-2 font-medium text-ink disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </section>
  )
}

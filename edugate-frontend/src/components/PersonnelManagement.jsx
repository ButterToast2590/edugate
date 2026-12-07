import { useState } from 'react'
import FacultyManagement from './FacultyManagement'
import CashierManagement from './CashierManagement'

const roles = [
  { id: 'all', label: 'All' },
  { id: 'faculty', label: 'School Personnel' },
  { id: 'cashier', label: 'Cashier' },
]

export default function PersonnelManagement() {
  const [role, setRole] = useState('all')

  return (
    <section>
      <div className="mt-8 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Personnel accounts</h2>
          <p className="mt-1 text-sm text-muted">
            Manage School Personnel and Cashier accounts. Choose a role to filter its accounts and creation form.
          </p>
        </div>
        <label className="grid gap-1 text-sm font-medium">
          Role
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
          >
            {roles.map((item) => (
              <option key={item.id} value={item.id}>{item.label}</option>
            ))}
          </select>
        </label>
      </div>
      {(role === 'all' || role === 'faculty') && <FacultyManagement />}
      {(role === 'all' || role === 'cashier') && <CashierManagement />}
    </section>
  )
}

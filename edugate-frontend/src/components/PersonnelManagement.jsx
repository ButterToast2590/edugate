import { useState } from 'react'
import FacultyManagement from './FacultyManagement'
import CashierManagement from './CashierManagement'

const roles = [
  { id: 'all', label: 'All accounts' },
  { id: 'faculty', label: 'School Personnel' },
  { id: 'cashier', label: 'Cashiers' },
]

export default function PersonnelManagement() {
  const [role, setRole] = useState('all')

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">Personnel accounts</h2>
          <p className="mt-1 text-sm text-muted">
            Manage staff access by role. New account passwords are shown once after creation.
          </p>
        </div>
        <div
          role="group"
          aria-label="Filter personnel accounts by role"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-2xl border border-border-subtle bg-page-surface p-1"
        >
          {roles.map((item) => {
            const isSelected = role === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setRole(item.id)}
                className={`rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors ${
                  isSelected
                    ? 'bg-soft-gold text-navy-primary shadow-sm'
                    : 'text-text-secondary hover:bg-card-surface hover:text-navy-primary'
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </div>
      {(role === 'all' || role === 'faculty') && <FacultyManagement />}
      {(role === 'all' || role === 'cashier') && <CashierManagement />}
    </section>
  )
}

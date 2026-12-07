import { Component, memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronUp, Database, Search } from 'lucide-react'

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="session-loading" role="alert">
          <div className="card panel" style={{ maxWidth: 480, width: '100%' }}>
            <div className="error-banner" style={{ marginBottom: 12 }}>
              <AlertTriangle size={18} aria-hidden="true" />
              <span>Something went wrong while rendering MediStock AI.</span>
            </div>
            <p className="muted" style={{ marginBottom: 16 }}>
              {this.state.message}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                this.setState({ hasError: false, message: '' })
                window.location.reload()
              }}
            >
              Reload application
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

export function ErrorBanner({ message, onRetry }) {
  if (!message) return null
  return (
    <div className="error-banner" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  )
}

export function formatNumber(value) {
  return new Intl.NumberFormat('en-IN').format(Number(value) || 0)
}

export function riskClass(risk) {
  if (risk === 'critical' || risk === 'expired') return 'critical'
  if (risk === 'high') return 'high'
  if (risk === 'watch') return 'watch'
  return 'healthy'
}

export function Metric({ label, value, sub, icon: Icon, tone = 'blue' }) {
  return (
    <article className="metric card">
      <div className="metric-top">
        <span className="metric-label">{label}</span>
        <div className={`metric-icon ${tone}`} aria-hidden="true">
          <Icon size={18} />
        </div>
      </div>
      <div className="metric-value">{value ?? '—'}</div>
      <div className="metric-sub">{sub}</div>
    </article>
  )
}

export function Badge({ risk, children }) {
  return <span className={`badge ${riskClass(risk)}`}>{children || risk}</span>
}

export function Empty({ text }) {
  return (
    <div className="empty">
      <Database size={20} aria-hidden="true" />
      <span>{text}</span>
    </div>
  )
}

export function SearchBox({ query, setQuery, label = 'Search medicine or facility' }) {
  const id = useId()
  return (
    <div className="searchbox">
      <Search size={16} aria-hidden="true" />
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        type="search"
        placeholder={`${label}…`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
    </div>
  )
}

export function FacilitySelect({ value, onChange, facilities, label = 'Filter by facility' }) {
  const id = useId()
  return (
    <div className="filter-field">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        className="select"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="all">All facilities</option>
        {facilities.map((f) => (
          <option value={String(f.id)} key={f.id}>
            {f.name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function MedicineSelect({ value, onChange, medicines, label = 'Filter by medicine' }) {
  const id = useId()
  return (
    <div className="filter-field">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <select
        id={id}
        className="select"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="all">All medicines</option>
        {medicines.map((m) => (
          <option value={String(m.id)} key={m.id}>
            {m.name}
          </option>
        ))}
      </select>
    </div>
  )
}

export function ExplainToggle({ item }) {
  const [open, setOpen] = useState(false)
  if (!item?.explanation && !item?.factors && !item?.constraints?.length) {
    return <span className="muted">No breakdown available</span>
  }
  const factorEntries = Object.entries(item.factors || {})
  return (
    <div className="explain-cell">
      <p className="rationale">{item.explanation || item.rationale || item.reason}</p>
      {(factorEntries.length > 0 || (item.constraints && item.constraints.length > 0)) && (
        <button
          type="button"
          className="text-btn explain-btn"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          {open ? 'Hide evidence' : 'Why & constraints'}
          {open ? (
            <ChevronUp size={14} aria-hidden="true" />
          ) : (
            <ChevronDown size={14} aria-hidden="true" />
          )}
        </button>
      )}
      {open && (
        <div className="explain-drawer">
          {factorEntries.length > 0 && (
            <dl className="factor-list">
              {factorEntries.map(([key, val]) => (
                <div key={key}>
                  <dt>{key.replace(/_/g, ' ')}</dt>
                  <dd>{val === null || val === undefined ? '—' : String(val)}</dd>
                </div>
              ))}
            </dl>
          )}
          {item.constraints?.length > 0 && (
            <ul className="constraint-list">
              {item.constraints.map((c, idx) => (
                <li key={idx}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export const Table = memo(function Table({ columns, rows, empty }) {
  const [sortKey, setSortKey] = useState(null)
  const [sortDir, setSortDir] = useState('asc')

  function handleSort(key) {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortKey(key)
      setSortDir('asc')
    }
  }

  const sortedRows = useMemo(() => {
    if (!sortKey) return rows
    const copy = [...rows]
    copy.sort((a, b) => {
      const va = a?.[sortKey]
      const vb = b?.[sortKey]
      if (va === vb) return 0
      if (va === null || va === undefined) return 1
      if (vb === null || vb === undefined) return -1
      const cmp =
        typeof va === 'number' && typeof vb === 'number'
          ? va - vb
          : String(va).localeCompare(String(vb))
      return sortDir === 'asc' ? cmp : -cmp
    })
    return copy
  }, [rows, sortKey, sortDir])

  return (
    <div className="table-scroll" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {columns.map((c) => {
              const isSortable = c.sortable !== false && !['actions', 'explanation', 'batches'].includes(c.key)
              const ariaSort =
                sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'
              return (
                <th key={c.key} scope="col" aria-sort={isSortable ? ariaSort : undefined}>
                  {isSortable ? (
                    <button type="button" className="sort-btn" onClick={() => handleSort(c.key)}>
                      {c.label}
                      {sortKey === c.key ? (
                        sortDir === 'asc' ? (
                          <ArrowUp size={12} aria-hidden="true" />
                        ) : (
                          <ArrowDown size={12} aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown size={12} aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    c.label
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length ? (
            sortedRows.map((r, i) => (
              <tr key={r.id || r.inventory_id || r.batch_id || r.proposal_id || i}>
                {columns.map((c) => (
                  <td key={c.key}>{c.render ? c.render(r) : r[c.key]}</td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={columns.length}>
                <Empty text={empty || 'No matching records'} />
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
})

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function ModalDialog({ open, onClose, labelledBy, children }) {
  const dialogRef = useRef(null)
  const previousFocusRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    previousFocusRef.current = document.activeElement

    const container = dialogRef.current
    if (container) {
      const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
      const preferred =
        focusables.find((el) => !el.classList.contains('icon-btn')) || focusables[0]
      preferred?.focus()
    }

    return () => {
      const prev = previousFocusRef.current
      if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
        prev.focus()
      }
    }
  }, [open])

  if (!open) return null

  function handleKeyDown(e) {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
      return
    }
    if (e.key !== 'Tab') return

    const container = dialogRef.current
    if (!container) return
    const focusables = Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR))
    if (focusables.length === 0) return

    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (e.shiftKey) {
      if (document.activeElement === first || !container.contains(document.activeElement)) {
        e.preventDefault()
        last.focus()
      }
    } else if (document.activeElement === last || !container.contains(document.activeElement)) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal-card card" ref={dialogRef} onKeyDown={handleKeyDown}>
        {children}
      </div>
    </div>
  )
}

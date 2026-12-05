import { useId, useState } from 'react'
import { ChevronDown, ChevronUp, Database, Search } from 'lucide-react'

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
      <div className={`metric-icon ${tone}`} aria-hidden="true">
        <Icon size={19} />
      </div>
      <div className="metric-label">{label}</div>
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
          {open ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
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

export function Table({ columns, rows, empty }) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length ? (
            rows.map((r, i) => (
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
}

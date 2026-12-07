import { useId, useMemo, useState } from 'react'
import { Activity, ArrowUpRight, BarChart3, Bot, ShieldCheck, Sparkles } from 'lucide-react'
import {
  Badge,
  Empty,
  ExplainToggle,
  FacilitySelect,
  MedicineSelect,
  SearchBox,
  Table,
} from './ui'

function matchesFilters(row, query, facility, medicine) {
  const facilityMatch = facility === 'all' || String(row.facility_id ?? row.receiver_id) === facility
  const medicineMatch = medicine === 'all' || String(row.medicine_id) === medicine
  const q = query.trim().toLowerCase()
  const text = `${row.facility || ''} ${row.donor || ''} ${row.receiver || ''} ${row.medicine || ''} ${row.batch_code || ''}`.toLowerCase()
  return facilityMatch && medicineMatch && (!q || text.includes(q))
}

export function InventoryPage({ rows, facilities, medicines }) {
  const [query, setQuery] = useState('')
  const [facility, setFacility] = useState('all')
  const [medicine, setMedicine] = useState('all')

  const filtered = useMemo(
    () => rows.filter((r) => matchesFilters(r, query, facility, medicine)),
    [rows, query, facility, medicine],
  )

  return (
    <section className="card panel">
      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search inventory" />
        <div className="toolbar-filters">
          <FacilitySelect value={facility} onChange={setFacility} facilities={facilities} />
          <MedicineSelect value={medicine} onChange={setMedicine} medicines={medicines} />
          <span className="result-count">{filtered.length} inventory records</span>
        </div>
      </div>
      <Table
        rows={filtered}
        empty="No inventory records match these filters"
        columns={[
          { key: 'medicine', label: 'Medicine' },
          { key: 'facility', label: 'Facility' },
          { key: 'total_stock', label: 'Total units' },
          { key: 'daily_consumption', label: 'Daily use' },
          { key: 'lead_time_days', label: 'Lead time (d)' },
          { key: 'inbound_qty', label: 'Inbound' },
          {
            key: 'batches',
            label: 'Batches',
            render: (r) => <span className="muted">{r.batches.length} batches</span>,
          },
        ]}
      />
    </section>
  )
}

export function RisksPage({ rows, facilities, medicines }) {
  const [query, setQuery] = useState('')
  const [facility, setFacility] = useState('all')
  const [medicine, setMedicine] = useState('all')

  const filtered = useMemo(
    () => rows.filter((r) => matchesFilters(r, query, facility, medicine)),
    [rows, query, facility, medicine],
  )

  return (
    <section className="card panel">
      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search stockout risks" />
        <div className="toolbar-filters">
          <FacilitySelect value={facility} onChange={setFacility} facilities={facilities} />
          <MedicineSelect value={medicine} onChange={setMedicine} medicines={medicines} />
        </div>
      </div>
      <Table
        rows={filtered}
        empty="No risk records match these filters"
        columns={[
          { key: 'medicine', label: 'Medicine' },
          { key: 'facility', label: 'Facility' },
          { key: 'usable_stock', label: 'Usable stock' },
          { key: 'daily_demand', label: 'Daily demand' },
          {
            key: 'days_of_cover',
            label: 'Days cover',
            render: (r) => <b>{r.days_of_cover}</b>,
          },
          {
            key: 'estimated_stockout_date',
            label: 'Est. stockout',
            render: (r) => r.estimated_stockout_date || '—',
          },
          { key: 'risk', label: 'Risk', render: (r) => <Badge risk={r.risk} /> },
          {
            key: 'explanation',
            label: 'Decision rationale',
            render: (r) => <ExplainToggle item={r} />,
          },
        ]}
      />
    </section>
  )
}

export function ExpiryPage({ rows, facilities, medicines }) {
  const [query, setQuery] = useState('')
  const [facility, setFacility] = useState('all')
  const [medicine, setMedicine] = useState('all')

  const filtered = useMemo(
    () => rows.filter((r) => matchesFilters(r, query, facility, medicine)),
    [rows, query, facility, medicine],
  )

  return (
    <section className="card panel">
      <div className="panel-head">
        <div>
          <h2>Batch expiry watchlist</h2>
          <p>Potential avoidable waste based on estimated consumption before expiry</p>
        </div>
        <span className="mini-tag">{filtered.length} BATCHES</span>
      </div>
      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search expiry batches" />
        <div className="toolbar-filters">
          <FacilitySelect value={facility} onChange={setFacility} facilities={facilities} />
          <MedicineSelect value={medicine} onChange={setMedicine} medicines={medicines} />
        </div>
      </div>
      <Table
        rows={filtered}
        empty="No batches match the expiry warning rules for these filters"
        columns={[
          { key: 'medicine', label: 'Medicine' },
          { key: 'facility', label: 'Facility' },
          { key: 'batch_code', label: 'Batch' },
          { key: 'quantity', label: 'Batch units' },
          { key: 'expiry_date', label: 'Expiry date' },
          { key: 'days_to_expiry', label: 'Days left' },
          { key: 'estimated_unused_units', label: 'Est. unused' },
          { key: 'risk', label: 'Risk', render: (r) => <Badge risk={r.risk} /> },
          {
            key: 'explanation',
            label: 'Decision rationale',
            render: (r) => <ExplainToggle item={r} />,
          },
        ]}
      />
    </section>
  )
}

export function TransfersPage({ rows, facilities, medicines, decide, pendingId, canApprove = true }) {
  const [query, setQuery] = useState('')
  const [facility, setFacility] = useState('all')
  const [medicine, setMedicine] = useState('all')

  const filtered = useMemo(
    () =>
      rows.filter((r) => {
        const facilityMatch =
          facility === 'all' ||
          String(r.receiver_id) === facility ||
          String(r.donor_id) === facility
        const medicineMatch = medicine === 'all' || String(r.medicine_id) === medicine
        const q = query.trim().toLowerCase()
        const text = `${r.donor} ${r.receiver} ${r.medicine} ${r.batch_code}`.toLowerCase()
        return facilityMatch && medicineMatch && (!q || text.includes(q))
      }),
    [rows, query, facility, medicine],
  )

  return (
    <section className="card panel">
      <div className="panel-head">
        <div>
          <h2>Feasible redistribution proposals</h2>
          <p>Donor safety-stock and expiry-aware suggestions · human approval required</p>
        </div>
        <span className="mini-tag">{filtered.length} PROPOSALS</span>
      </div>
      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search transfers" />
        <div className="toolbar-filters">
          <FacilitySelect value={facility} onChange={setFacility} facilities={facilities} />
          <MedicineSelect value={medicine} onChange={setMedicine} medicines={medicines} />
        </div>
      </div>
      <Table
        rows={filtered}
        empty="No feasible transfer proposals match these filters."
        columns={[
          { key: 'medicine', label: 'Medicine' },
          { key: 'donor', label: 'Donor facility' },
          { key: 'receiver', label: 'Receiving facility' },
          { key: 'quantity', label: 'Proposed units' },
          { key: 'batch_code', label: 'Batch' },
          { key: 'batch_expiry', label: 'Batch expiry' },
          { key: 'transit_days', label: 'Transit (d)' },
          {
            key: 'explanation',
            label: 'Why this match',
            render: (r) => <ExplainToggle item={r} />,
          },
          {
            key: 'actions',
            label: 'Decision',
            render: (r) => {
              if (r.status === 'approved' || r.status === 'rejected') {
                return (
                  <div className="decision-status">
                    <Badge risk={r.status === 'approved' ? 'healthy' : 'critical'}>
                      {r.status}
                    </Badge>
                    {r.reviewer && <small className="muted">by {r.reviewer}</small>}
                  </div>
                )
              }
              if (!canApprove) {
                return <span className="muted">Read-only · Manager approval required</span>
              }
              const isBusy = pendingId === r.id
              return (
                <div className="table-actions">
                  <button
                    type="button"
                    className="approve"
                    disabled={isBusy}
                    onClick={() => decide(r.id, 'approve')}
                    aria-label={`Approve transfer ${r.medicine} to ${r.receiver}`}
                  >
                    {isBusy ? 'Saving…' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    className="reject"
                    disabled={isBusy}
                    onClick={() => decide(r.id, 'reject')}
                    aria-label={`Reject transfer ${r.medicine} to ${r.receiver}`}
                  >
                    Reject
                  </button>
                </div>
              )
            },
          },
        ]}
      />
    </section>
  )
}

export function ProcurementPage({ rows, facilities, medicines }) {
  const [query, setQuery] = useState('')
  const [facility, setFacility] = useState('all')
  const [medicine, setMedicine] = useState('all')

  const filtered = useMemo(
    () => rows.filter((r) => matchesFilters(r, query, facility, medicine)),
    [rows, query, facility, medicine],
  )

  return (
    <section className="card panel">
      <div className="panel-head">
        <div>
          <h2>Procurement recommendations</h2>
          <p>Estimated requirement after usable stock, confirmed inbound, and proposed transfers</p>
        </div>
        <span className="mini-tag">{filtered.length} ACTIONS</span>
      </div>
      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search procurement" />
        <div className="toolbar-filters">
          <FacilitySelect value={facility} onChange={setFacility} facilities={facilities} />
          <MedicineSelect value={medicine} onChange={setMedicine} medicines={medicines} />
        </div>
      </div>
      <Table
        rows={filtered}
        empty="No additional procurement requirement matches these filters"
        columns={[
          { key: 'medicine', label: 'Medicine' },
          { key: 'facility', label: 'Facility' },
          {
            key: 'recommended_quantity',
            label: 'Suggested units',
            render: (r) => <b className="quantity">{r.recommended_quantity}</b>,
          },
          { key: 'forecast_horizon_days', label: 'Horizon (d)' },
          { key: 'usable_stock', label: 'Usable stock' },
          { key: 'confirmed_inbound', label: 'Confirmed inbound' },
          {
            key: 'explanation',
            label: 'Calculation rationale',
            render: (r) => <ExplainToggle item={r} />,
          },
        ]}
      />
    </section>
  )
}

export function AssistantPage({ insight, load, busy }) {
  const stockoutEvidence = insight?.verified_data?.top_stockout_risks || []
  const expiryEvidence = insight?.verified_data?.top_expiry_risks || []
  const transferEvidence = insight?.verified_data?.transfer_proposals || []
  const procEvidence = insight?.verified_data?.procurement_actions || []

  return (
    <div className="assistant-layout">
      <section className="card assistant-card">
        <div className="assistant-hero">
          <div className="assistant-avatar" aria-hidden="true">
            <Bot size={27} />
          </div>
          <div>
            <span className="eyebrow">MEDISTOCK INTELLIGENCE</span>
            <h2>Supply decision assistant</h2>
            <p>Evidence-grounded explanations from the platform&apos;s deterministic inventory engines.</p>
          </div>
        </div>

        <div className="assistant-body">
          {insight ? (
            <>
              <div className="mode-line">
                <span className="live-dot" aria-hidden="true" />
                {insight.mode === 'gemini'
                  ? 'Gemini-enhanced explanation'
                  : 'Deterministic rules-based explanation'}
                <button type="button" className="text-btn refresh-insight" onClick={load} disabled={busy}>
                  {busy ? 'Refreshing…' : 'Regenerate'}
                </button>
              </div>
              <p className="assistant-copy">{insight.explanation}</p>

              <h3>Verified system evidence</h3>
              <div className="evidence-grid">
                <div>
                  <b>{insight.verified_data?.summary?.critical_risks ?? 0}</b>
                  <span>Critical risks</span>
                </div>
                <div>
                  <b>{transferEvidence.length}</b>
                  <span>Transfer proposals shown</span>
                </div>
                <div>
                  <b>{procEvidence.length}</b>
                  <span>Procurement actions shown</span>
                </div>
              </div>

              {stockoutEvidence.length > 0 && (
                <>
                  <h3>Top stockout drivers</h3>
                  <ul className="evidence-list">
                    {stockoutEvidence.map((item, idx) => (
                      <li key={idx}>
                        <b>
                          {item.medicine} · {item.facility}
                        </b>{' '}
                        <Badge risk={item.risk} />
                        <p>{item.explanation}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {expiryEvidence.length > 0 && (
                <>
                  <h3>Top expiry drivers</h3>
                  <ul className="evidence-list">
                    {expiryEvidence.map((item, idx) => (
                      <li key={idx}>
                        <b>
                          {item.medicine} ({item.batch_code}) · {item.facility}
                        </b>{' '}
                        <Badge risk={item.risk} />
                        <p>{item.explanation}</p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <div className="assistant-placeholder">
              <Sparkles size={28} aria-hidden="true" />
              <h3>Generate a network decision brief</h3>
              <p>
                Analyse current stockout risks, expiry drivers, feasible transfers, and procurement
                actions. Gemini is optional; verified rule-based explanations are always available.
              </p>
              <button type="button" className="btn btn-primary" onClick={load} disabled={busy}>
                {busy ? 'Analysing…' : 'Generate AI insights'} <ArrowUpRight size={15} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </section>

      <aside className="card panel guardrail">
        <ShieldCheck size={22} aria-hidden="true" />
        <h3>Responsible AI guardrails</h3>
        <ul>
          <li>Quantities and risks are calculated by deterministic code.</li>
          <li>AI explains verified results; it does not invent inventory facts.</li>
          <li>All transfers and purchases require human review.</li>
          <li>No patient-identifiable data is used.</li>
        </ul>
      </aside>
    </div>
  )
}

export function Simulator({ scenario, setScenario, facilities, run, result, busy }) {
  const demandId = useId()
  const delayId = useId()
  const facilityId = useId()
  const highRiskCount = useMemo(
    () => (result?.risks || []).filter((r) => ['critical', 'high'].includes(r.risk)).length,
    [result],
  )

  return (
    <div className="sim-layout">
      <section className="card panel sim-controls">
        <div className="panel-head">
          <div>
            <h2>Scenario controls</h2>
            <p>Stress-test supply resilience without changing base inventory.</p>
          </div>
          <Activity size={19} aria-hidden="true" />
        </div>

        <label className="field-label" htmlFor={facilityId}>
          Target facility
        </label>
        <select
          id={facilityId}
          className="select full-select"
          value={scenario.facility_id || 'all'}
          onChange={(e) => setScenario({ ...scenario, facility_id: e.target.value })}
        >
          <option value="all">All facilities (network-wide)</option>
          {facilities.map((f) => (
            <option key={f.id} value={String(f.id)}>
              {f.name}
            </option>
          ))}
        </select>

        <label className="field-label" htmlFor={demandId}>
          Demand multiplier <b>{Number(scenario.demand_multiplier).toFixed(1)}×</b>
        </label>
        <input
          id={demandId}
          type="range"
          min="0.5"
          max="3"
          step="0.1"
          value={scenario.demand_multiplier}
          onChange={(e) => setScenario({ ...scenario, demand_multiplier: Number(e.target.value) })}
        />
        <div className="range-labels">
          <span>Lower demand (0.5×)</span>
          <span>Demand surge (3.0×)</span>
        </div>

        <label className="field-label" htmlFor={delayId}>
          Additional supplier delay <b>{scenario.extra_supplier_delay_days} days</b>
        </label>
        <input
          id={delayId}
          type="range"
          min="0"
          max="21"
          step="1"
          value={scenario.extra_supplier_delay_days}
          onChange={(e) =>
            setScenario({ ...scenario, extra_supplier_delay_days: Number(e.target.value) })
          }
        />
        <div className="range-labels">
          <span>No delay (0d)</span>
          <span>3-week delay (21d)</span>
        </div>

        <button type="button" className="btn btn-primary full" onClick={run} disabled={busy}>
          {busy ? 'Running scenario…' : 'Run what-if analysis'} <ArrowUpRight size={16} aria-hidden="true" />
        </button>
        <p className="fine-print">
          Simulation is calculated in memory. It does not mutate inventory records or execute
          procurement.
        </p>
      </section>

      <section className="card panel sim-results">
        <div className="panel-head">
          <div>
            <h2>Scenario results</h2>
            <p>{result ? 'Updated analysis for selected assumptions' : 'Run a scenario to see its impact'}</p>
          </div>
          <BarChart3 size={19} aria-hidden="true" />
        </div>
        {result ? (
          <>
            <div className="sim-kpis">
              <div>
                <b>{highRiskCount}</b>
                <span>High / critical risks</span>
              </div>
              <div>
                <b>{result.transfer_proposals.length}</b>
                <span>Transfer proposals</span>
              </div>
              <div>
                <b>{result.procurement.length}</b>
                <span>Procurement actions</span>
              </div>
            </div>
            <h3>Highest-risk facility / medicine pairs</h3>
            <div className="sim-list">
              {result.risks.slice(0, 7).map((r) => (
                <div key={r.inventory_id}>
                  <span>
                    <b>{r.medicine}</b>
                    <small>
                      {r.facility}
                      {r.estimated_stockout_date ? ` · Est. stockout ${r.estimated_stockout_date}` : ''}
                    </small>
                  </span>
                  <span>
                    <Badge risk={r.risk} />
                    <b>{r.days_of_cover}d</b>
                  </span>
                </div>
              ))}
            </div>
            <p className="fine-print">{result.message}</p>
          </>
        ) : (
          <Empty text="No scenario has been run yet" />
        )}
      </section>
    </div>
  )
}

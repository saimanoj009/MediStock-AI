import { useEffect, useId, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  Building2,
  ChevronRight,
  Package,
  Sparkles,
  Truck,
} from 'lucide-react'
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { fetchTrends } from '../api'
import { Badge, Empty, FacilitySelect, Metric, formatNumber, riskClass } from './ui'

export default function Overview({ data, s, facilities, setPage }) {
  const [trendDays, setTrendDays] = useState(14)
  const [trendFacility, setTrendFacility] = useState('all')
  const [trends, setTrends] = useState(null)
  const [trendLoading, setTrendLoading] = useState(true)
  const [trendError, setTrendError] = useState('')
  const daysSelectId = useId()

  useEffect(() => {
    let active = true
    async function loadTrends() {
      setTrendLoading(true)
      setTrendError('')
      try {
        const res = await fetchTrends(trendDays, trendFacility)
        if (active) setTrends(res)
      } catch (e) {
        if (active) {
          setTrendError(e.response?.data?.detail || 'Could not load historical consumption trends.')
        }
      } finally {
        if (active) setTrendLoading(false)
      }
    }
    loadTrends()
    return () => {
      active = false
    }
  }, [trendDays, trendFacility])

  const criticalCount = Number(s?.critical_risks ?? 0)
  const highCount = Number(s?.high_risks ?? 0)
  const highPriorityCount = criticalCount + highCount

  const filteredRisks = (data.risks || []).filter(
    (r) => trendFacility === 'all' || String(r.facility_id) === trendFacility,
  )
  const urgent = filteredRisks
    .filter((r) => ['critical', 'high'].includes(r.risk))
    .slice(0, 5)

  const hasTrendData = Boolean(trends && trends.days_with_data > 0)

  return (
    <>
      <div className="metric-grid">
        <Metric
          label="Healthcare facilities"
          value={s?.facility_count ?? 0}
          sub="Connected demo facilities"
          icon={Building2}
        />
        <Metric
          label="Usable medicine units"
          value={formatNumber(s?.usable_units ?? 0)}
          sub="Non-expired batch stock"
          icon={Package}
          tone="teal"
        />
        <Metric
          label="High-priority risks"
          value={highPriorityCount}
          sub={`${criticalCount} critical · ${highCount} high`}
          icon={AlertTriangle}
          tone="orange"
        />
        <Metric
          label="Transfer opportunities"
          value={s?.transfer_proposals ?? 0}
          sub="Constraint-checked proposals"
          icon={Truck}
          tone="purple"
        />
      </div>

      <div className="dashboard-grid">
        <section className="card panel chart-panel" aria-labelledby="trends-heading">
          <div className="panel-head">
            <div>
              <h2 id="trends-heading">Historical consumption trend</h2>
              <p>
                {trends
                  ? `${trends.facility_name || 'All facilities'} · ${trends.start_date} to ${trends.end_date}`
                  : 'Loading historical consumption records…'}
              </p>
            </div>
            <div className="trend-controls">
              <FacilitySelect
                value={trendFacility}
                onChange={setTrendFacility}
                facilities={facilities}
                label="Filter trends by facility"
              />
              <label htmlFor={daysSelectId} className="sr-only">
                Trend window days
              </label>
              <select
                id={daysSelectId}
                className="select"
                aria-label="Trend window days"
                value={trendDays}
                onChange={(e) => setTrendDays(Number(e.target.value))}
              >
                <option value={7}>7 days</option>
                <option value={14}>14 days</option>
                <option value={30}>30 days</option>
              </select>
            </div>
          </div>

          <div className="chart-legend">
            <span>
              <i className="legend-demand" aria-hidden="true" />
              Recorded daily consumption
            </span>
            <span>
              <i className="legend-stock" aria-hidden="true" />
              Configured baseline demand
            </span>
            {trends && trends.missing_days > 0 && (
              <span className="missing-note" role="status">
                {trends.missing_days} day(s) missing data (not treated as zero)
              </span>
            )}
          </div>

          {trendError ? (
            <div className="error-banner" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{trendError}</span>
            </div>
          ) : trendLoading ? (
            <div className="loading chart-loading">
              <div className="spinner" aria-hidden="true" />
              Loading consumption history…
            </div>
          ) : !hasTrendData ? (
            <div className="chart-empty">
              <Empty text="No recorded consumption data available for the selected facility and date range." />
            </div>
          ) : (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trends.series} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="demandFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#315fc8" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#315fc8" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#e5eaf2" vertical={false} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={{ fill: '#4b5565', fontSize: 12 }} />
                  <YAxis axisLine={false} tickLine={false} tick={{ fill: '#4b5565', fontSize: 12 }} />
                  <Tooltip
                    formatter={(val, name) => [
                      val === null || val === undefined ? 'Missing data' : `${val} units`,
                      name === 'consumed_units' ? 'Recorded consumption' : 'Baseline demand',
                    ]}
                    contentStyle={{ border: '1px solid #d7dfec', borderRadius: 10, fontSize: 12 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="consumed_units"
                    stroke="#315fc8"
                    strokeWidth={2.5}
                    fill="url(#demandFill)"
                    connectNulls={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="baseline_daily_demand"
                    stroke="#148066"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    fill="transparent"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          <div className="chart-foot">
            <span>
              Avg daily: <b>{trends?.average_daily_consumption ?? 0}</b> units · Total:{' '}
              <b>{formatNumber(trends?.total_consumed ?? 0)}</b> units
            </span>
            <span>
              {trends?.days_with_data ?? 0} of {trends?.days ?? trendDays} days with recorded data
            </span>
          </div>
        </section>

        <section className="card panel risk-panel" aria-labelledby="priority-alerts-heading">
          <div className="panel-head">
            <div>
              <h2 id="priority-alerts-heading">Priority stockout alerts</h2>
              <p>
                {trendFacility === 'all'
                  ? 'Network-wide facilities needing attention'
                  : 'Filtered to selected facility'}
              </p>
            </div>
            <button type="button" className="text-btn" onClick={() => setPage('Stockout risks')}>
              View all <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="alert-list">
            {urgent.length ? (
              urgent.map((r) => (
                <div className="alert-row" key={r.inventory_id}>
                  <div className={`alert-icon ${riskClass(r.risk)}`} aria-hidden="true">
                    <AlertTriangle size={16} />
                  </div>
                  <div className="alert-info">
                    <b>{r.medicine}</b>
                    <span>{r.facility}</span>
                  </div>
                  <div className="alert-right">
                    <Badge risk={r.risk} />
                    <small>
                      {r.days_of_cover}d cover
                      {r.estimated_stockout_date ? ` · out ${r.estimated_stockout_date}` : ''}
                    </small>
                  </div>
                </div>
              ))
            ) : (
              <Empty text="No high-priority alerts detected for this selection" />
            )}
          </div>
        </section>
      </div>

      <div className="bottom-grid">
        <section className="card panel">
          <div className="panel-head">
            <div>
              <h2>Network snapshot</h2>
              <p>Current analysis coverage</p>
            </div>
            <Activity size={18} className="muted" aria-hidden="true" />
          </div>
          <div className="snapshot-grid">
            <div>
              <b>{s?.medicine_count ?? 0}</b>
              <span>Medicine types</span>
            </div>
            <div>
              <b>{s?.inventory_records ?? 0}</b>
              <span>Facility-stock pairs</span>
            </div>
            <div>
              <b>{s?.expiry_batches ?? 0}</b>
              <span>Expiry watch batches</span>
            </div>
          </div>
        </section>

        <section className="card action-card">
          <div className="action-icon" aria-hidden="true">
            <Sparkles size={21} />
          </div>
          <div>
            <h2>Turn insight into action</h2>
            <p>
              Review feasible redistribution and procurement recommendations with transparent
              calculations and constraints.
            </p>
            <button
              type="button"
              className="btn btn-dark"
              onClick={() => setPage('AI decision center')}
            >
              Open AI decision center <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    </>
  )
}

import { useEffect, useId, useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  CalendarClock,
  ChevronRight,
  Package,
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
import { fetchTrends, getApiErrorMessage } from '../api'
import { Badge, Empty, ErrorBanner, FacilitySelect, Metric, formatNumber, riskClass } from './ui'

const CHART_MARGIN = { top: 8, right: 8, left: -12, bottom: 0 }
const AXIS_TICK = { fill: '#475569', fontSize: 12 }
const TOOLTIP_STYLE = { border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 12 }
const TOOLTIP_FORMATTER = (val, name) => [
  val === null || val === undefined ? 'Missing data' : `${val} units`,
  name === 'consumed_units' ? 'Recorded consumption' : 'Baseline demand',
]

export default function Overview({
  data,
  s,
  facilities,
  setPage,
  getTrendsCached,
  trendsVersion = 0,
}) {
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
        const loader = getTrendsCached || fetchTrends
        const res = await loader(trendDays, trendFacility)
        if (active) setTrends(res)
      } catch (e) {
        if (active) {
          setTrendError(getApiErrorMessage(e, 'Could not load historical consumption trends.'))
        }
      } finally {
        if (active) setTrendLoading(false)
      }
    }
    loadTrends()
    return () => {
      active = false
    }
  }, [trendDays, trendFacility, getTrendsCached, trendsVersion])

  const criticalCount = Number(s?.critical_risks ?? 0)
  const highCount = Number(s?.high_risks ?? 0)
  const highPriorityCount = criticalCount + highCount

  const filteredRisks = useMemo(
    () =>
      (data.risks || []).filter(
        (r) => trendFacility === 'all' || String(r.facility_id) === trendFacility,
      ),
    [data.risks, trendFacility],
  )
  const urgent = useMemo(
    () =>
      filteredRisks
        .filter((r) => ['critical', 'high'].includes(r.risk))
        .slice(0, 5),
    [filteredRisks],
  )

  const filteredExpiry = useMemo(
    () =>
      (data.expiry || [])
        .filter((e) => trendFacility === 'all' || String(e.facility_id) === trendFacility)
        .slice(0, 3),
    [data.expiry, trendFacility],
  )

  const filteredTransfers = useMemo(
    () =>
      (data.transfers || [])
        .filter(
          (t) =>
            trendFacility === 'all' ||
            String(t.donor_id) === trendFacility ||
            String(t.receiver_id) === trendFacility,
        )
        .slice(0, 3),
    [data.transfers, trendFacility],
  )

  const hasTrendData = Boolean(trends && trends.days_with_data > 0)

  return (
    <>
      <div className="metric-grid">
        <Metric
          label="Healthcare facilities"
          value={s?.facility_count ?? 0}
          sub="In current access scope"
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
            <ErrorBanner message={trendError} />
          ) : trendLoading ? (
            <div className="loading chart-loading" role="status">
              <div className="spinner" aria-hidden="true" />
              Loading consumption history…
            </div>
          ) : !hasTrendData ? (
            <div className="chart-empty">
              <Empty text="No recorded consumption data available for the selected facility and date range." />
            </div>
          ) : (
            <div
              className="chart-wrap"
              role="img"
              aria-label={`Historical consumption chart for ${trends.facility_name || 'All facilities'} from ${trends.start_date} to ${trends.end_date}: average ${trends.average_daily_consumption} units per day across ${trends.days_with_data} recorded days.`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trends.series} margin={CHART_MARGIN}>
                  <defs>
                    <linearGradient id="demandFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#1d4ed8" stopOpacity={0.16} />
                      <stop offset="95%" stopColor="#1d4ed8" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} tick={AXIS_TICK} />
                  <YAxis axisLine={false} tickLine={false} tick={AXIS_TICK} />
                  <Tooltip
                    formatter={TOOLTIP_FORMATTER}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Area
                    type="monotone"
                    dataKey="consumed_units"
                    stroke="#1d4ed8"
                    strokeWidth={2.2}
                    fill="url(#demandFill)"
                    connectNulls={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="baseline_daily_demand"
                    stroke="#0f766e"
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
                  ? 'Facilities needing immediate attention'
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

      <div className="overview-secondary-grid">
        <section className="card panel" aria-labelledby="expiry-preview-heading">
          <div className="panel-head">
            <div>
              <h2 id="expiry-preview-heading">Expiry watchlist</h2>
              <p>Near-expiry &amp; excess batches</p>
            </div>
            <button
              type="button"
              className="text-btn"
              onClick={() => setPage('Expiry intelligence')}
            >
              Details <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="alert-list">
            {filteredExpiry.length ? (
              filteredExpiry.map((item) => (
                <div className="alert-row" key={item.batch_id}>
                  <div className={`alert-icon ${riskClass(item.risk)}`} aria-hidden="true">
                    <CalendarClock size={15} />
                  </div>
                  <div className="alert-info">
                    <b>
                      {item.medicine} ({item.batch_code})
                    </b>
                    <span>{item.facility}</span>
                  </div>
                  <div className="alert-right">
                    <Badge risk={item.risk} />
                    <small>{item.days_to_expiry}d left</small>
                  </div>
                </div>
              ))
            ) : (
              <Empty text="No expiry warnings for this selection" />
            )}
          </div>
        </section>

        <section className="card panel" aria-labelledby="redistribution-preview-heading">
          <div className="panel-head">
            <div>
              <h2 id="redistribution-preview-heading">Redistribution queue</h2>
              <p>Safety-stock constrained transfers</p>
            </div>
            <button type="button" className="text-btn" onClick={() => setPage('Redistribution')}>
              Review <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
          <div className="alert-list">
            {filteredTransfers.length ? (
              filteredTransfers.map((tr) => (
                <div className="alert-row" key={tr.id}>
                  <div className="alert-icon watch" aria-hidden="true">
                    <ArrowLeftRight size={15} />
                  </div>
                  <div className="alert-info">
                    <b>
                      {tr.medicine} ({tr.quantity} units)
                    </b>
                    <span>
                      {tr.donor} → {tr.receiver}
                    </span>
                  </div>
                  <div className="alert-right">
                    <Badge
                      risk={
                        tr.status === 'approved'
                          ? 'healthy'
                          : tr.status === 'rejected'
                            ? 'critical'
                            : 'watch'
                      }
                    >
                      {tr.status}
                    </Badge>
                    <small>{tr.transit_days}d transit</small>
                  </div>
                </div>
              ))
            ) : (
              <Empty text="No transfer proposals in current scope" />
            )}
          </div>
        </section>

        <section className="card action-card">
          <div>
            <div className="panel-head">
              <div>
                <h2>Network coverage</h2>
                <p>Active intelligence scope</p>
              </div>
            </div>
            <div className="snapshot-grid">
              <div>
                <b>{s?.medicine_count ?? 0}</b>
                <span>Medicines</span>
              </div>
              <div>
                <b>{s?.inventory_records ?? 0}</b>
                <span>Stock pairs</span>
              </div>
              <div>
                <b>{s?.procurement_actions ?? 0}</b>
                <span>Procurements</span>
              </div>
            </div>
          </div>
          <div>
            <p>
              Review deterministic decision rationale, constraints, and procurement formulas in the
              AI decision center.
            </p>
            <button
              type="button"
              className="btn btn-dark full"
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

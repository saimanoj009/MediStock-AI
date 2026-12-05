import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Bot,
  CalendarClock,
  ChevronRight,
  CircleHelp,
  HeartPulse,
  LayoutDashboard,
  Menu,
  Package,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  X,
} from 'lucide-react'
import {
  fetchDashboardData,
  fetchInsights,
  runSimulation as runSimulationApi,
  submitTransferDecision,
} from './api'
import Overview from './components/Overview'
import {
  AssistantPage,
  ExpiryPage,
  InventoryPage,
  ProcurementPage,
  RisksPage,
  Simulator,
  TransfersPage,
} from './components/Views'

const navItems = [
  ['Overview', LayoutDashboard],
  ['Inventory', Package],
  ['Stockout risks', AlertTriangle],
  ['Expiry intelligence', CalendarClock],
  ['Redistribution', ArrowLeftRight],
  ['Procurement', ShoppingCart],
  ['AI decision center', Bot],
  ['What-if simulator', Activity],
]

export default function App() {
  const [page, setPage] = useState('Overview')
  const [data, setData] = useState({
    summary: null,
    risks: [],
    expiry: [],
    transfers: [],
    procurement: [],
    inventory: [],
  })
  const [facilities, setFacilities] = useState([])
  const [medicines, setMedicines] = useState([])
  const [insight, setInsight] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [scenario, setScenario] = useState({
    demand_multiplier: 1.3,
    extra_supplier_delay_days: 2,
    facility_id: 'all',
  })
  const [simulation, setSimulation] = useState(null)
  const [busy, setBusy] = useState(false)
  const [pendingDecisionId, setPendingDecisionId] = useState(null)
  const [mobileNav, setMobileNav] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [authToken, setAuthToken] = useState('')
  const [toast, setToast] = useState('')

  const closeDrawerRef = useRef(null)
  const openDrawerRef = useRef(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetchDashboardData()
      setData({
        summary: res.summary,
        risks: res.risks,
        expiry: res.expiry,
        transfers: res.transfers,
        procurement: res.procurement,
        inventory: res.inventory,
      })
      setFacilities(res.facilities)
      setMedicines(res.medicines)
    } catch (e) {
      setError(
        e.response?.data?.detail ||
          'Cannot connect to the API. Start the FastAPI backend and refresh.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (mobileNav) {
      closeDrawerRef.current?.focus()
    }
  }, [mobileNav])

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        if (guideOpen) {
          setGuideOpen(false)
        } else if (mobileNav) {
          setMobileNav(false)
          openDrawerRef.current?.focus()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [mobileNav, guideOpen])

  async function handleLoadInsight() {
    setBusy(true)
    try {
      const res = await fetchInsights()
      setInsight(res)
    } catch (e) {
      setToast(e.response?.data?.detail || 'AI insight service is unavailable. Check backend connection.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRunSimulation() {
    setBusy(true)
    try {
      const res = await runSimulationApi(scenario)
      setSimulation(res)
    } catch (e) {
      setToast(e.response?.data?.detail || 'Simulation failed. Check backend connection.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDecide(id, decision) {
    setPendingDecisionId(id)
    try {
      const res = await submitTransferDecision(id, decision, 'Demo reviewer', null, authToken)
      setData((prev) => ({
        ...prev,
        transfers: prev.transfers.map((t) =>
          t.id === id
            ? {
                ...t,
                status: res.status,
                approved: res.approved,
                reviewer: res.reviewer,
                decided_at: res.decided_at,
              }
            : t,
        ),
      }))
      setToast(`Proposal ${res.status} and persisted in audit log. No physical stock moved.`)
    } catch (e) {
      setToast(e.response?.data?.detail || 'Could not record decision.')
    } finally {
      setPendingDecisionId(null)
    }
  }

  const s = data.summary || {}
  const riskCount = (data.risks || []).filter((r) => ['critical', 'high'].includes(r.risk)).length

  return (
    <div className="app-shell">
      {mobileNav && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => {
            setMobileNav(false)
            openDrawerRef.current?.focus()
          }}
        />
      )}

      <aside className={`sidebar ${mobileNav ? 'open' : ''}`} aria-label="Sidebar navigation">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <HeartPulse size={22} />
          </div>
          <div>
            <strong>
              MediStock<span> AI</span>
            </strong>
            <small>SUPPLY INTELLIGENCE</small>
          </div>
          <button
            ref={closeDrawerRef}
            type="button"
            className="mobile-close"
            onClick={() => {
              setMobileNav(false)
              openDrawerRef.current?.focus()
            }}
            aria-label="Close navigation"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="workspace">
          <div className="workspace-dot" aria-hidden="true" /> DEMO NETWORK
        </div>

        <div className="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation">
          {navItems.map(([label, Icon]) => (
            <button
              type="button"
              key={label}
              className={`nav-item ${page === label ? 'active' : ''}`}
              aria-current={page === label ? 'page' : undefined}
              onClick={() => {
                setPage(label)
                setMobileNav(false)
              }}
            >
              <Icon size={18} aria-hidden="true" />
              <span>{label}</span>
              {label === 'Stockout risks' && riskCount > 0 && (
                <b className="nav-count" aria-label={`${riskCount} high priority risks`}>
                  {riskCount}
                </b>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="safety-note">
            <ShieldCheck size={17} aria-hidden="true" />
            <div>
              <b>Decision support only</b>
              <span>Human approval required for every action.</span>
            </div>
          </div>
          <button
            type="button"
            className="nav-item"
            onClick={() => {
              setGuideOpen(true)
              setMobileNav(false)
            }}
          >
            <CircleHelp size={18} aria-hidden="true" />
            <span>Decision &amp; auth guide</span>
          </button>
          <div className="user-row">
            <div className="avatar" aria-hidden="true">
              DM
            </div>
            <div>
              <b>Demo Manager</b>
              <small>Network administrator</small>
            </div>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            ref={openDrawerRef}
            type="button"
            className="icon-btn menu-btn"
            onClick={() => setMobileNav(true)}
            aria-label="Open navigation"
            aria-expanded={mobileNav}
          >
            <Menu aria-hidden="true" />
          </button>
          <div className="breadcrumbs">
            Workspace <ChevronRight size={14} aria-hidden="true" /> <b>{page}</b>
          </div>
          <div className="top-actions">
            <span className="live-status">
              <i aria-hidden="true" /> Synthetic demo data
            </span>
            <button type="button" className="icon-btn" onClick={load} aria-label="Refresh data">
              <RefreshCw size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn notification"
              onClick={() => setPage('Stockout risks')}
              aria-label={`View ${riskCount} high-priority stockout alerts`}
            >
              <Bell size={17} aria-hidden="true" />
              {riskCount > 0 && <i aria-hidden="true" />}
            </button>
            <div className="avatar" aria-hidden="true">
              DM
            </div>
          </div>
        </header>

        <section className="content">
          {error && (
            <div className="error-banner" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>{error}</span>
              <button type="button" onClick={load}>
                Retry
              </button>
            </div>
          )}

          <div className="page-heading">
            <div>
              <div className="eyebrow">HEALTHCARE SUPPLY NETWORK / INDIA</div>
              <h1>{page}</h1>
              <p>
                {page === 'Overview'
                  ? 'A clear view of medicine availability, emerging risks and recommended actions.'
                  : 'Monitor network-wide medicine supply and operational decisions.'}
              </p>
            </div>
            <div className="heading-actions">
              <span className="date-chip">
                <CalendarClock size={15} aria-hidden="true" />{' '}
                {new Date().toLocaleDateString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                })}
              </span>
              <button type="button" className="btn btn-primary" onClick={load}>
                <RefreshCw size={15} aria-hidden="true" /> Refresh analysis
              </button>
            </div>
          </div>

          {loading ? (
            <div className="loading" role="status">
              <div className="spinner" aria-hidden="true" />
              Loading supply intelligence…
            </div>
          ) : (
            <>
              {page === 'Overview' && (
                <Overview data={data} s={s} facilities={facilities} setPage={setPage} />
              )}
              {page === 'Inventory' && (
                <InventoryPage
                  rows={data.inventory}
                  facilities={facilities}
                  medicines={medicines}
                />
              )}
              {page === 'Stockout risks' && (
                <RisksPage rows={data.risks} facilities={facilities} medicines={medicines} />
              )}
              {page === 'Expiry intelligence' && (
                <ExpiryPage rows={data.expiry} facilities={facilities} medicines={medicines} />
              )}
              {page === 'Redistribution' && (
                <TransfersPage
                  rows={data.transfers}
                  facilities={facilities}
                  medicines={medicines}
                  decide={handleDecide}
                  pendingId={pendingDecisionId}
                />
              )}
              {page === 'Procurement' && (
                <ProcurementPage
                  rows={data.procurement}
                  facilities={facilities}
                  medicines={medicines}
                />
              )}
              {page === 'AI decision center' && (
                <AssistantPage insight={insight} load={handleLoadInsight} busy={busy} />
              )}
              {page === 'What-if simulator' && (
                <Simulator
                  scenario={scenario}
                  setScenario={setScenario}
                  facilities={facilities}
                  run={handleRunSimulation}
                  result={simulation}
                  busy={busy}
                />
              )}
            </>
          )}

          <footer>
            <span>© 2026 MediStock AI · Prototype using synthetic data</span>
            <span>Built for transparent, human-reviewed supply decisions</span>
          </footer>
        </section>
      </main>

      {guideOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guide-title"
        >
          <div className="modal-card card">
            <div className="panel-head">
              <div>
                <h2 id="guide-title">Decision Logic &amp; Deployment Guide</h2>
                <p>Transparent rules and authentication configuration</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close guide"
                onClick={() => setGuideOpen(false)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <ul className="guide-list">
              <li>
                <b>Stockout risk:</b> Excludes expired batches; blends 14-day consumption (70%) with
                baseline (30%) and compares days of cover against lead time + safety buffer.
              </li>
              <li>
                <b>Redistribution:</b> Preserves donor safety-stock floor, prevents batch
                double-allocation, and enforces transit + 7-day expiry buffer.
              </li>
              <li>
                <b>Authentication:</b> Set <code>API_AUTH_TOKEN</code> on the backend for protected
                deployments. Never embed secrets in frontend <code>VITE_*</code> variables; enter a
                session-only reviewer token below when backend auth is enabled.
              </li>
            </ul>
            <div className="token-box">
              <label className="field-label" htmlFor="session-auth-token">
                Session reviewer token (in-memory only)
              </label>
              <input
                id="session-auth-token"
                type="password"
                className="select full-select"
                placeholder="Optional bearer token for transfer approvals"
                value={authToken}
                onChange={(e) => setAuthToken(e.target.value)}
                autoComplete="off"
              />
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  )
}

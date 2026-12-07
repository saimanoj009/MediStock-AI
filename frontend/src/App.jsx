import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Bot,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  HeartPulse,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Users,
  X,
} from 'lucide-react'
import {
  fetchDashboardData,
  fetchInsights,
  fetchTrends,
  getApiErrorMessage,
  runSimulation as runSimulationApi,
  submitTransferDecision,
} from './api'
import LoginPage from './components/LoginPage'
import Overview from './components/Overview'
import { ErrorBanner, ModalDialog } from './components/ui'
import { useAuth } from './context/AuthContext'

const AdminUsersPage = lazy(() => import('./components/AdminUsersPage'))

function lazyView(exportName) {
  return lazy(() =>
    import('./components/Views').then((mod) => ({ default: mod[exportName] })),
  )
}

const AssistantPage = lazyView('AssistantPage')
const ExpiryPage = lazyView('ExpiryPage')
const InventoryPage = lazyView('InventoryPage')
const ProcurementPage = lazyView('ProcurementPage')
const RisksPage = lazyView('RisksPage')
const Simulator = lazyView('Simulator')
const TransfersPage = lazyView('TransfersPage')

const OPERATIONS_NAV = [
  ['Overview', LayoutDashboard],
  ['Inventory', Package],
  ['Stockout risks', AlertTriangle],
  ['Expiry intelligence', CalendarClock],
  ['Redistribution', ArrowLeftRight],
  ['Procurement', ShoppingCart],
]

const INTELLIGENCE_NAV = [
  ['AI decision center', Bot],
  ['What-if simulator', Activity],
]

const ROLE_LABELS = {
  admin: 'Administrator',
  manager: 'Hospital Manager',
  staff: 'Staff',
}

function getInitials(name) {
  if (!name) return 'U'
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('')
}

export default function App() {
  const { user, hydrating, logout, isAdmin, canApproveTransfers } = useAuth()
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
  const [hasLoaded, setHasLoaded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [trendsVersion, setTrendsVersion] = useState(0)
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
  const [profileOpen, setProfileOpen] = useState(false)
  const [guideOpen, setGuideOpen] = useState(false)
  const [toast, setToast] = useState('')

  const closeDrawerRef = useRef(null)
  const openDrawerRef = useRef(null)
  const sidebarRef = useRef(null)
  const profileWrapRef = useRef(null)
  const profileTriggerRef = useRef(null)
  const profileMenuRef = useRef(null)
  const trendsCacheRef = useRef(new Map())
  const [cachedUsers, setCachedUsers] = useState(null)

  const getTrendsCached = useCallback(async (days, facilityId) => {
    const key = `${days}:${facilityId}`
    if (trendsCacheRef.current.has(key)) {
      return trendsCacheRef.current.get(key)
    }
    const promise = fetchTrends(days, facilityId).catch((err) => {
      trendsCacheRef.current.delete(key)
      throw err
    })
    trendsCacheRef.current.set(key, promise)
    return promise
  }, [])

  const load = useCallback(
    async ({ isRefresh = false } = {}) => {
      if (!user) return
      if (isRefresh) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError('')
      trendsCacheRef.current.clear()
      if (isRefresh) {
        setCachedUsers(null)
      }
      // Prefetch default 14d all-facilities trends alongside dashboard data to avoid waterfall.
      const defaultTrendsPromise = getTrendsCached(14, 'all')
      // Prevent unhandled rejection if dashboard fails or Overview is not active.
      defaultTrendsPromise.catch(() => {})
      setTrendsVersion((v) => v + 1)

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
        setHasLoaded(true)
      } catch (e) {
        setError(
          getApiErrorMessage(
            e,
            'Cannot connect to the API. Start the FastAPI backend and refresh.',
          ),
        )
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [user, getTrendsCached],
  )

  useEffect(() => {
    if (user) {
      import('./components/Views')
      load()
    } else {
      setData({
        summary: null,
        risks: [],
        expiry: [],
        transfers: [],
        procurement: [],
        inventory: [],
      })
      setInsight(null)
      setSimulation(null)
      setProfileOpen(false)
      setPage('Overview')
      setHasLoaded(false)
      setRefreshing(false)
      trendsCacheRef.current.clear()
      setCachedUsers(null)
    }
  }, [user, load])

  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!mobileNav) return undefined
    closeDrawerRef.current?.focus()
    const drawer = sidebarRef.current
    if (!drawer) return undefined
    function handleDrawerKeyDown(e) {
      if (e.key !== 'Tab') return
      const focusables = Array.from(
        drawer.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null)
      if (!focusables.length) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    drawer.addEventListener('keydown', handleDrawerKeyDown)
    return () => drawer.removeEventListener('keydown', handleDrawerKeyDown)
  }, [mobileNav])

  useEffect(() => {
    if (profileOpen) {
      const firstItem = profileMenuRef.current?.querySelector('[role="menuitem"]')
      firstItem?.focus()
    }
  }, [profileOpen])

  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        if (profileOpen) {
          setProfileOpen(false)
          profileTriggerRef.current?.focus()
        } else if (mobileNav && !guideOpen) {
          setMobileNav(false)
          openDrawerRef.current?.focus()
        }
      }
    }
    function handleClickOutside(e) {
      if (profileWrapRef.current && !profileWrapRef.current.contains(e.target)) {
        setProfileOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [mobileNav, guideOpen, profileOpen])

  function handleProfileMenuKeyDown(e) {
    const items = Array.from(profileMenuRef.current?.querySelectorAll('[role="menuitem"]') || [])
    if (items.length === 0) return
    const currentIndex = items.indexOf(document.activeElement)

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(currentIndex + 1) % items.length].focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(currentIndex - 1 + items.length) % items.length].focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0].focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1].focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setProfileOpen(false)
      profileTriggerRef.current?.focus()
    }
  }

  const handleLoadInsight = useCallback(async () => {
    setBusy(true)
    try {
      const res = await fetchInsights()
      setInsight(res)
    } catch (e) {
      setToast(
        getApiErrorMessage(e, 'AI insight service is unavailable. Check backend connection.'),
      )
    } finally {
      setBusy(false)
    }
  }, [])

  const handleRunSimulation = useCallback(async () => {
    setBusy(true)
    try {
      const res = await runSimulationApi(scenario)
      setSimulation(res)
    } catch (e) {
      setToast(getApiErrorMessage(e, 'Simulation failed. Check backend connection.'))
    } finally {
      setBusy(false)
    }
  }, [scenario])

  const handleDecide = useCallback(async (id, decision) => {
    setPendingDecisionId(id)
    try {
      const res = await submitTransferDecision(id, decision, null)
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
      setToast(getApiErrorMessage(e, 'Could not record decision.'))
    } finally {
      setPendingDecisionId(null)
    }
  }, [])

  const s = data.summary || {}
  const riskCount = useMemo(
    () => (data.risks || []).filter((r) => ['critical', 'high'].includes(r.risk)).length,
    [data.risks],
  )
  const formattedDate = useMemo(
    () =>
      new Date().toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
    [],
  )
  const roleLabel = ROLE_LABELS[user?.role] || user?.role
  const initials = getInitials(user?.full_name)

  if (hydrating) {
    return (
      <div className="session-loading" role="status">
        <div className="spinner" aria-hidden="true" />
        <span>Verifying clinical session…</span>
      </div>
    )
  }

  if (!user) {
    return <LoginPage />
  }

  function renderNavButton([label, Icon]) {
    return (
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
    )
  }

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

      <aside
        ref={sidebarRef}
        className={`sidebar ${mobileNav ? 'open' : ''}`}
        role={mobileNav ? 'dialog' : undefined}
        aria-modal={mobileNav ? 'true' : undefined}
        aria-label="Sidebar navigation"
      >
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <HeartPulse size={21} />
          </div>
          <div>
            <strong>
              MediStock<span> AI</span>
            </strong>
            <small>Supply Intelligence</small>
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
          <div className="workspace-dot" aria-hidden="true" />
          <span>{user.facility_name ? user.facility_name : 'Network Operations'}</span>
        </div>

        <nav aria-label="Main navigation">
          <div className="nav-section">
            <div className="nav-label">Operations</div>
            {OPERATIONS_NAV.map(renderNavButton)}
          </div>

          <div className="nav-section">
            <div className="nav-label">Intelligence</div>
            {INTELLIGENCE_NAV.map(renderNavButton)}
          </div>

          {isAdmin && (
            <div className="nav-section">
              <div className="nav-label">Administration</div>
              {renderNavButton(['User management', Users])}
            </div>
          )}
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
            <span>Data &amp; governance</span>
          </button>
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
            MediStock AI <ChevronRight size={14} aria-hidden="true" /> <b>{page}</b>
          </div>

          <div className="top-actions">
            <button type="button" className="icon-btn" onClick={load} aria-label="Refresh data">
              <RefreshCw size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn notification"
              onClick={() => setPage('Stockout risks')}
              aria-label={`View ${riskCount} high-priority stockout alerts`}
            >
              <Bell size={16} aria-hidden="true" />
              {riskCount > 0 && <i aria-hidden="true" />}
            </button>

            <div className="profile-menu-wrap" ref={profileWrapRef}>
              <button
                ref={profileTriggerRef}
                type="button"
                className="profile-trigger"
                aria-label={`Account menu for ${user.full_name} (${roleLabel})`}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                onClick={() => setProfileOpen((prev) => !prev)}
              >
                <div className="avatar" aria-hidden="true">
                  {initials}
                </div>
                <div className="profile-trigger-text">
                  <b>{user.full_name}</b>
                  <small>{roleLabel}</small>
                </div>
                <ChevronDown size={14} aria-hidden="true" />
              </button>

              {profileOpen && (
                <div
                  className="profile-dropdown"
                  role="menu"
                  aria-label="User account actions"
                  ref={profileMenuRef}
                  onKeyDown={handleProfileMenuKeyDown}
                >
                  <div className="profile-dropdown-header">
                    <b>{user.full_name}</b>
                    <span>{user.email}</span>
                    <span className="badge healthy">{roleLabel}</span>
                  </div>
                  <div className="profile-meta-row">
                    <span>Facility scope</span>
                    <strong>{user.facility_name || 'All facilities'}</strong>
                  </div>
                  <div className="profile-dropdown-actions">
                    <button
                      type="button"
                      className="dropdown-item"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false)
                        setGuideOpen(true)
                      }}
                    >
                      <CircleHelp size={15} aria-hidden="true" /> Data &amp; governance
                    </button>
                    <button
                      type="button"
                      className="dropdown-item danger"
                      role="menuitem"
                      onClick={logout}
                      aria-label="Sign out"
                    >
                      <LogOut size={15} aria-hidden="true" /> Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <section className="content">
          <ErrorBanner message={error} onRetry={() => load({ isRefresh: hasLoaded })} />

          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {user.facility_name ? user.facility_name : 'Healthcare Supply Network'}
              </div>
              <h1>{page}</h1>
              <p>
                {page === 'Overview'
                  ? 'Operational visibility into medicine availability, emerging stockout risks, and redistribution.'
                  : 'Monitor facility-scoped medicine supply, explainable risk drivers, and audit-logged decisions.'}
              </p>
            </div>
            <div className="heading-actions">
              <span className="date-chip">
                <CalendarClock size={15} aria-hidden="true" /> {formattedDate}
              </span>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => load({ isRefresh: hasLoaded })}
                disabled={refreshing}
                aria-busy={refreshing}
              >
                <RefreshCw size={15} aria-hidden="true" />{' '}
                {refreshing ? 'Refreshing…' : 'Refresh analysis'}
              </button>
            </div>
          </div>

          {loading && !hasLoaded ? (
            <div className="loading" role="status">
              <div className="spinner" aria-hidden="true" />
              Loading supply intelligence…
            </div>
          ) : (
            <Suspense
              fallback={
                <div className="loading" role="status">
                  <div className="spinner" aria-hidden="true" />
                  Loading view…
                </div>
              }
            >
              {page === 'Overview' && (
                <Overview
                  data={data}
                  s={s}
                  facilities={facilities}
                  setPage={setPage}
                  getTrendsCached={getTrendsCached}
                  trendsVersion={trendsVersion}
                />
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
                  canApprove={canApproveTransfers}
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
              {page === 'User management' && (
                <AdminUsersPage
                  facilities={facilities}
                  cachedUsers={cachedUsers}
                  onUsersChange={setCachedUsers}
                />
              )}
            </Suspense>
          )}

          <footer>
            <span>© 2026 MediStock AI · Healthcare Supply Intelligence</span>
            <span>Transparent, human-reviewed operational decision support</span>
          </footer>
        </section>
      </main>

      <ModalDialog
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        labelledBy="guide-title"
      >
        <div className="panel-head">
          <div>
            <h2 id="guide-title">Data Source &amp; Governance</h2>
            <p>Transparent rules, simulated dataset disclosure, and session security</p>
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
            <b>Simulated dataset disclosure:</b> Inventory, batch expiry, and consumption
            records in this demonstration are synthetic healthcare data, not live hospital
            patient or clinical records.
          </li>
          <li>
            <b>Stockout &amp; redistribution rules:</b> Expired batches are excluded, donor
            safety-stock floors are preserved, and batch double-allocation is prevented.
          </li>
          <li>
            <b>Session security:</b> Authenticated via HttpOnly session cookies with CSRF
            protection, role-based access control, and server-side session revocation.
          </li>
        </ul>
      </ModalDialog>

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  )
}

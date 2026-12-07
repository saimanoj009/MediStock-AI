import axios from 'axios'

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD ? '/api' : 'http://localhost:8000/api')
const CSRF_COOKIE_NAME = 'medistock_csrf'

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
  withCredentials: true,
})

export function readCookie(name) {
  if (typeof document === 'undefined') return ''
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`))
  if (!match) return ''
  const raw = match.split('=').slice(1).join('=')
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

let onUnauthorized = null
export function setUnauthorizedHandler(handler) {
  onUnauthorized = handler
}

api.interceptors.request.use((config) => {
  const method = (config.method || 'get').toLowerCase()
  if (['post', 'put', 'patch', 'delete'].includes(method)) {
    const csrfToken = readCookie(CSRF_COOKIE_NAME)
    if (csrfToken) {
      config.headers = config.headers || {}
      config.headers['X-CSRF-Token'] = csrfToken
    }
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status
    const url = error?.config?.url || ''
    const isAuthProbe = url.includes('/auth/login') || url.includes('/auth/me')
    if (status === 401 && !isAuthProbe && typeof onUnauthorized === 'function') {
      onUnauthorized()
    }
    return Promise.reject(error)
  },
)

export function getApiErrorMessage(err, fallback = 'An unexpected error occurred.') {
  const detail = err?.response?.data?.detail
  if (typeof detail === 'string' && detail.trim()) {
    return detail
  }
  if (Array.isArray(detail) && detail.length > 0) {
    const messages = detail
      .map((item) => (typeof item === 'string' ? item : item?.msg))
      .filter((msg) => typeof msg === 'string' && msg.trim())
    if (messages.length > 0) {
      return messages.join('; ')
    }
  }
  if (detail && typeof detail === 'object' && typeof detail.message === 'string' && detail.message.trim()) {
    return detail.message
  }
  return fallback
}

export async function loginApi(email, password) {
  const response = await api.post('/auth/login', { email, password })
  return response.data
}

export async function logoutApi() {
  const response = await api.post('/auth/logout')
  return response.data
}

export async function fetchMe() {
  const response = await api.get('/auth/me')
  return response.data
}

export async function fetchDashboardData() {
  const [summary, risks, expiry, transfers, procurement, inventory, facilities, medicines] =
    await Promise.all([
      api.get('/summary'),
      api.get('/stockout-risks'),
      api.get('/expiry-risks'),
      api.get('/redistribution'),
      api.get('/procurement'),
      api.get('/inventory'),
      api.get('/facilities'),
      api.get('/medicines'),
    ])
  return {
    summary: summary.data,
    risks: risks.data,
    expiry: expiry.data,
    transfers: transfers.data,
    procurement: procurement.data,
    inventory: inventory.data,
    facilities: facilities.data,
    medicines: medicines.data,
  }
}

export async function fetchTrends(days = 14, facilityId = 'all') {
  const params = { days }
  if (facilityId && facilityId !== 'all') {
    params.facility_id = Number(facilityId)
  }
  const response = await api.get('/trends', { params })
  return response.data
}

export async function fetchInsights() {
  const response = await api.get('/assistant/insights')
  return response.data
}

export async function runSimulation(payload) {
  const body = {
    demand_multiplier: Number(payload.demand_multiplier),
    extra_supplier_delay_days: Number(payload.extra_supplier_delay_days),
  }
  if (payload.facility_id && payload.facility_id !== 'all') {
    body.facility_id = Number(payload.facility_id)
  }
  const response = await api.post('/simulate', body)
  return response.data
}

export async function submitTransferDecision(proposalId, decision, notes = null) {
  const response = await api.post(`/transfers/${encodeURIComponent(proposalId)}/decision`, {
    decision,
    notes,
  })
  return response.data
}

export async function fetchAdminUsers() {
  const response = await api.get('/admin/users')
  return response.data
}

export async function createAdminUser(payload) {
  const response = await api.post('/admin/users', payload)
  return response.data
}

export async function updateAdminUser(userId, payload) {
  const response = await api.patch(`/admin/users/${Number(userId)}`, payload)
  return response.data
}

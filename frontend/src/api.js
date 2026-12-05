import axios from 'axios'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000/api'

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
})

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

export async function submitTransferDecision(
  proposalId,
  decision,
  reviewer = 'Demo reviewer',
  notes = null,
  authToken = '',
) {
  const headers = {}
  if (authToken && authToken.trim()) {
    headers.Authorization = `Bearer ${authToken.trim()}`
  }
  const response = await api.post(
    `/transfers/${encodeURIComponent(proposalId)}/decision`,
    { decision, reviewer, notes },
    { headers },
  )
  return response.data
}

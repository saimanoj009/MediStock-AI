import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { api } from '../api'

const mockFacilities = [
  { id: 1, name: 'District General Hospital', city: 'Guntur', region: 'Central' },
  { id: 2, name: 'Community Health Centre North', city: 'Tenali', region: 'Central' },
]

const mockMedicines = [
  { id: 1, name: 'Paracetamol 500 mg', category: 'Analgesic', unit: 'tablets' },
  { id: 2, name: 'Amoxicillin 500 mg', category: 'Antibiotic', unit: 'capsules' },
]

const mockSummary = {
  facility_count: 2,
  medicine_count: 2,
  inventory_records: 2,
  usable_units: 275,
  critical_risks: 1,
  high_risks: 1,
  expiry_batches: 1,
  transfer_proposals: 1,
  procurement_actions: 1,
}

const mockRisks = [
  {
    inventory_id: 1,
    facility_id: 1,
    facility: 'District General Hospital',
    medicine_id: 1,
    medicine: 'Paracetamol 500 mg',
    usable_stock: 35,
    daily_demand: 18,
    days_of_cover: 1.9,
    required_cover_days: 10,
    estimated_stockout_date: '2026-12-07',
    risk: 'critical',
    explanation: 'Usable stock (35 units) covers 1.9 days vs. 10 days required.',
    factors: { usable_stock: 35, daily_demand: 18, required_cover_days: 10 },
    constraints: ['Excludes expired batches', 'Requires 10 days cover'],
  },
  {
    inventory_id: 2,
    facility_id: 2,
    facility: 'Community Health Centre North',
    medicine_id: 2,
    medicine: 'Amoxicillin 500 mg',
    usable_stock: 25,
    daily_demand: 8,
    days_of_cover: 3.1,
    required_cover_days: 8,
    estimated_stockout_date: '2026-12-08',
    risk: 'high',
    explanation: 'Usable stock (25 units) covers 3.1 days vs. 8 days required.',
    factors: { usable_stock: 25, daily_demand: 8, required_cover_days: 8 },
    constraints: ['Excludes expired batches'],
  },
]

const mockInventory = [
  {
    id: 1,
    facility_id: 1,
    facility: 'District General Hospital',
    medicine_id: 1,
    medicine: 'Paracetamol 500 mg',
    total_stock: 35,
    daily_consumption: 18,
    lead_time_days: 7,
    inbound_qty: 25,
    batches: [{ id: 1, batch_code: 'B11A', quantity: 35, expiry_date: '2027-01-10' }],
  },
  {
    id: 2,
    facility_id: 2,
    facility: 'Community Health Centre North',
    medicine_id: 2,
    medicine: 'Amoxicillin 500 mg',
    total_stock: 25,
    daily_consumption: 8,
    lead_time_days: 5,
    inbound_qty: 0,
    batches: [{ id: 2, batch_code: 'B22A', quantity: 25, expiry_date: '2027-02-10' }],
  },
]

const mockTransfers = [
  {
    id: 'proposal-1-2-9',
    medicine_id: 1,
    medicine: 'Paracetamol 500 mg',
    donor_id: 2,
    donor: 'Community Health Centre North',
    receiver_id: 1,
    receiver: 'District General Hospital',
    quantity: 40,
    batch_code: 'B21A',
    batch_expiry: '2027-01-20',
    transit_days: 1,
    status: 'proposed',
    approved: false,
    reviewer: null,
    explanation: 'Transfer 40 units while preserving donor safety stock.',
    factors: { proposed_quantity: 40, transit_days: 1 },
    constraints: ['Preserves donor safety-stock floor'],
  },
]

const mockTrendsAll = {
  days: 14,
  facility_id: null,
  facility_name: 'All facilities',
  start_date: '2026-11-21',
  end_date: '2026-12-04',
  days_with_data: 12,
  missing_days: 2,
  current_usable_stock: 275,
  baseline_daily_demand: 26,
  total_consumed: 312,
  average_daily_consumption: 26,
  series: [
    { date: '2026-12-03', day: 'Thu 03 Dec', consumed_units: 25, has_data: true, baseline_daily_demand: 26 },
    { date: '2026-12-04', day: 'Fri 04 Dec', consumed_units: null, has_data: false, baseline_daily_demand: 26 },
  ],
}

function setupDefaultMocks() {
  vi.spyOn(api, 'get').mockImplementation((url, config) => {
    if (url === '/summary') return Promise.resolve({ data: mockSummary })
    if (url === '/stockout-risks') return Promise.resolve({ data: mockRisks })
    if (url === '/expiry-risks') return Promise.resolve({ data: [] })
    if (url === '/redistribution') return Promise.resolve({ data: mockTransfers })
    if (url === '/procurement') return Promise.resolve({ data: [] })
    if (url === '/inventory') return Promise.resolve({ data: mockInventory })
    if (url === '/facilities') return Promise.resolve({ data: mockFacilities })
    if (url === '/medicines') return Promise.resolve({ data: mockMedicines })
    if (url === '/trends') {
      if (config?.params?.facility_id === 1) {
        return Promise.resolve({
          data: {
            ...mockTrendsAll,
            facility_id: 1,
            facility_name: 'District General Hospital',
            days_with_data: 0,
            missing_days: 14,
            total_consumed: 0,
            average_daily_consumption: 0,
            series: [],
          },
        })
      }
      return Promise.resolve({ data: mockTrendsAll })
    }
    return Promise.resolve({ data: {} })
  })
}

describe('MediStock AI Dashboard', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('renders NaN-safe KPIs and alerts with role="alert" when API fails', async () => {
    vi.spyOn(api, 'get').mockRejectedValue(new Error('Network error'))
    render(<App />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Cannot connect to the API')
    expect(document.body.textContent).not.toContain('NaN')
  })

  it('integrates /api/trends, displays missing-day notice, and filters trends by facility', async () => {
    setupDefaultMocks()
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText(/2 day\(s\) missing data/i)).toBeInTheDocument()
    expect(screen.getByText(/12 of 14 days with recorded data/i)).toBeInTheDocument()

    const trendFacilitySelect = screen.getByLabelText('Filter trends by facility')
    await user.selectOptions(trendFacilitySelect, '1')

    expect(
      await screen.findByText(/No recorded consumption data available for the selected facility/i),
    ).toBeInTheDocument()
  })

  it('keeps search state independent between Inventory and Stockout risks and toggles explainability', async () => {
    setupDefaultMocks()
    const user = userEvent.setup()
    render(<App />)

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /Inventory/i }))

    const invSearch = await screen.findByPlaceholderText(/Search inventory/i)
    await user.type(invSearch, 'Paracetamol')
    expect(screen.getByText('1 inventory records')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Stockout risks/i }))
    const riskSearch = await screen.findByPlaceholderText(/Search stockout risks/i)
    expect(riskSearch).toHaveValue('')
    expect(screen.getByRole('cell', { name: 'Amoxicillin 500 mg' })).toBeInTheDocument()

    const whyButtons = screen.getAllByRole('button', { name: /Why & constraints/i })
    await user.click(whyButtons[0])
    expect(await screen.findByText('Excludes expired batches')).toBeInTheDocument()
  })

  it('persists transfer approval decision and updates row status', async () => {
    setupDefaultMocks()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        proposal_id: 'proposal-1-2-9',
        decision: 'approve',
        status: 'approved',
        approved: true,
        reviewer: 'Demo reviewer',
        decided_at: '2026-12-05T14:45:00Z',
        recorded: true,
      },
    })
    const user = userEvent.setup()
    render(<App />)

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /Redistribution/i }))

    const approveBtn = await screen.findByRole('button', {
      name: /Approve transfer Paracetamol 500 mg/i,
    })
    await user.click(approveBtn)

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith(
        '/transfers/proposal-1-2-9/decision',
        { decision: 'approve', reviewer: 'Demo reviewer', notes: null },
        { headers: {} },
      )
    })

    expect(await screen.findByText('approved')).toBeInTheDocument()
    expect(screen.getByText(/by Demo reviewer/i)).toBeInTheDocument()
  })

  it('runs what-if simulation with facility filter and displays results', async () => {
    setupDefaultMocks()
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        scenario: { demand_multiplier: 1.3, extra_supplier_delay_days: 2, facility_id: 1 },
        risks: [mockRisks[0]],
        transfer_proposals: [],
        procurement: [],
        message: 'Scenario is calculated in memory; base inventory has not been changed.',
      },
    })
    const user = userEvent.setup()
    render(<App />)

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /What-if simulator/i }))

    await user.selectOptions(screen.getByLabelText('Target facility'), '1')
    await user.click(screen.getByRole('button', { name: /Run what-if analysis/i }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/simulate', {
        demand_multiplier: 1.3,
        extra_supplier_delay_days: 2,
        facility_id: 1,
      })
    })

    expect(
      await screen.findByText(/Scenario is calculated in memory; base inventory has not been changed/i),
    ).toBeInTheDocument()
  })

  it('opens and closes Decision & auth guide modal with Escape', async () => {
    setupDefaultMocks()
    const user = userEvent.setup()
    render(<App />)

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /Decision & auth guide/i }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Decision Logic & Deployment Guide/i)).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })
})

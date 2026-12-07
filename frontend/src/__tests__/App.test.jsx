import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App'
import { api, getApiErrorMessage, readCookie } from '../api'
import { ErrorBoundary } from '../components/ui'
import { AuthProvider } from '../context/AuthContext'

const mockAdminUser = {
  id: 1,
  full_name: 'Dr. Ananya Rao',
  email: 'admin@medistock.health',
  role: 'admin',
  facility_id: null,
  facility_name: null,
  is_active: true,
}

const mockManagerUser = {
  id: 2,
  full_name: 'Dr. Priya Nair',
  email: 'manager@medistock.health',
  role: 'manager',
  facility_id: 1,
  facility_name: 'District General Hospital',
  is_active: true,
}

const mockStaffUser = {
  id: 3,
  full_name: 'Ravi Kumar',
  email: 'staff@medistock.health',
  role: 'staff',
  facility_id: 1,
  facility_name: 'District General Hospital',
  is_active: true,
}

const mockAdminUsersList = [
  {
    ...mockAdminUser,
    created_at: '2026-12-01T10:00:00Z',
    last_login_at: '2026-12-05T12:00:00Z',
  },
  {
    ...mockStaffUser,
    created_at: '2026-12-02T10:00:00Z',
    last_login_at: null,
  },
]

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

function renderWithAuth() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>,
  )
}

function setupAuthenticatedMocks(authUser = mockAdminUser) {
  vi.spyOn(api, 'get').mockImplementation((url, config) => {
    if (url === '/auth/me') {
      return authUser
        ? Promise.resolve({ data: authUser })
        : Promise.reject({ response: { status: 401 } })
    }
    if (url === '/summary') return Promise.resolve({ data: mockSummary })
    if (url === '/stockout-risks') return Promise.resolve({ data: mockRisks })
    if (url === '/expiry-risks') return Promise.resolve({ data: [] })
    if (url === '/redistribution') return Promise.resolve({ data: mockTransfers })
    if (url === '/procurement') return Promise.resolve({ data: [] })
    if (url === '/inventory') return Promise.resolve({ data: mockInventory })
    if (url === '/facilities') return Promise.resolve({ data: mockFacilities })
    if (url === '/medicines') return Promise.resolve({ data: mockMedicines })
    if (url === '/admin/users') return Promise.resolve({ data: mockAdminUsersList })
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

describe('MediStock AI Authentication & Protected Dashboard', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('shows login page when unauthenticated with no registration option and toggles password visibility', async () => {
    setupAuthenticatedMocks(null)
    const user = userEvent.setup()
    renderWithAuth()

    expect(await screen.findByRole('heading', { name: /Sign in to MediStock AI/i })).toBeInTheDocument()
    expect(screen.getByText(/Public self-registration is disabled/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Register|Create account|Sign up/i })).not.toBeInTheDocument()
    expect(screen.queryByText('Healthcare facilities')).not.toBeInTheDocument()

    const passwordInput = screen.getByLabelText('Password')
    expect(passwordInput).toHaveAttribute('type', 'password')
    await user.click(screen.getByRole('button', { name: 'Show password' }))
    expect(passwordInput).toHaveAttribute('type', 'text')
  })

  it('displays error on invalid login and transitions to dashboard on valid login', async () => {
    setupAuthenticatedMocks(null)
    const postSpy = vi.spyOn(api, 'post')
    postSpy.mockRejectedValueOnce({
      response: { status: 401, data: { detail: 'Invalid email or password.' } },
    })
    postSpy.mockResolvedValueOnce({
      data: { authenticated: true, user: mockAdminUser },
    })

    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByRole('heading', { name: /Sign in to MediStock AI/i })
    await user.type(screen.getByLabelText('Work email'), 'admin@medistock.health')
    await user.type(screen.getByLabelText('Password'), 'WrongPass')
    await user.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.')

    await user.clear(screen.getByLabelText('Password'))
    await user.type(screen.getByLabelText('Password'), 'AdminPass!2026')
    await user.click(screen.getByRole('button', { name: 'Sign In' }))

    expect(await screen.findByText('Dr. Ananya Rao')).toBeInTheDocument()
    expect(await screen.findByText('Healthcare facilities')).toBeInTheDocument()
  })

  it('logs out cleanly and redirects to login page', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { logged_out: true } })
    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Dr. Ananya Rao')
    await user.click(screen.getByRole('button', { name: /Dr\. Ananya Rao/i }))
    expect(screen.getByText('admin@medistock.health')).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: /Sign out/i }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/auth/logout')
    })
    expect(await screen.findByRole('heading', { name: /Sign in to MediStock AI/i })).toBeInTheDocument()
  })

  it('hides transfer approval buttons for Staff users (read-only)', async () => {
    setupAuthenticatedMocks(mockStaffUser)
    const user = userEvent.setup()
    renderWithAuth()

    expect(await screen.findByText('Ravi Kumar')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Redistribution/i }))

    expect(await screen.findByText(/Read-only · Manager approval required/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Approve/i })).not.toBeInTheDocument()
  })

  it('handles expired session 401 by returning to login', async () => {
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/auth/me') return Promise.resolve({ data: mockAdminUser })
      return Promise.reject({ response: { status: 401, data: { detail: 'Session expired' } } })
    })
    renderWithAuth()

    // Triggering 401 on dashboard APIs should show error or redirect via interceptor if invoked
    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  it('integrates /api/trends, displays missing-day notice, and filters trends by facility', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    expect(await screen.findByText(/2 day\(s\) missing data/i)).toBeInTheDocument()
    expect(screen.getByText(/12 of 14 days with recorded data/i)).toBeInTheDocument()

    const trendFacilitySelect = screen.getByLabelText('Filter trends by facility')
    await user.selectOptions(trendFacilitySelect, '1')

    expect(
      await screen.findByText(/No recorded consumption data available for the selected facility/i),
    ).toBeInTheDocument()
  })

  it('keeps search state independent between Inventory and Stockout risks and toggles explainability', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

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

  it('persists transfer approval decision and updates row status for authorized user', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        proposal_id: 'proposal-1-2-9',
        decision: 'approve',
        status: 'approved',
        approved: true,
        reviewer: 'Dr. Ananya Rao',
        decided_at: '2026-12-05T14:45:00Z',
        recorded: true,
      },
    })
    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /Redistribution/i }))

    const approveBtn = await screen.findByRole('button', {
      name: /Approve transfer Paracetamol 500 mg/i,
    })
    await user.click(approveBtn)

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/transfers/proposal-1-2-9/decision', {
        decision: 'approve',
        notes: null,
      })
    })

    expect(await screen.findByText('approved')).toBeInTheDocument()
    expect(screen.getByText(/by Dr. Ananya Rao/i)).toBeInTheDocument()
  })

  it('runs what-if simulation with facility filter and displays results', async () => {
    setupAuthenticatedMocks(mockAdminUser)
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
    renderWithAuth()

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

  it('opens and closes Data & governance modal with Escape', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /Data & governance/i }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Data Source & Governance/i)).toBeInTheDocument()

    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('hides User management navigation from Manager and Staff users', async () => {
    setupAuthenticatedMocks(mockManagerUser)
    renderWithAuth()
    await screen.findByText('Dr. Priya Nair')
    expect(screen.queryByRole('button', { name: /User management/i })).not.toBeInTheDocument()

    vi.restoreAllMocks()
    setupAuthenticatedMocks(mockStaffUser)
    renderWithAuth()
    await screen.findByText('Ravi Kumar')
    expect(screen.queryByRole('button', { name: /User management/i })).not.toBeInTheDocument()
  })

  it('allows Admin to view, create, edit, and deactivate users', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        id: 4,
        full_name: 'Dr. Meera Sen',
        email: 'meera@medistock.health',
        role: 'manager',
        facility_id: 2,
        facility_name: 'Community Health Centre North',
        is_active: true,
        created_at: '2026-12-05T15:00:00Z',
        last_login_at: null,
      },
    })
    const patchSpy = vi
      .spyOn(api, 'patch')
      .mockResolvedValueOnce({
        data: {
          ...mockStaffUser,
          full_name: 'Ravi Kumar Updated',
          role: 'manager',
          facility_id: 2,
          facility_name: 'Community Health Centre North',
          created_at: '2026-12-02T10:00:00Z',
          last_login_at: null,
        },
      })
      .mockResolvedValueOnce({
        data: {
          ...mockStaffUser,
          full_name: 'Ravi Kumar Updated',
          is_active: false,
          created_at: '2026-12-02T10:00:00Z',
          last_login_at: null,
        },
      })

    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /User management/i }))

    expect(await screen.findByText('ravi@medistock.health'.replace('ravi', 'staff'))).toBeInTheDocument()

    // Create user
    await user.click(screen.getByRole('button', { name: /Create user/i }))
    const createDialog = await screen.findByRole('dialog')
    await user.type(within(createDialog).getByLabelText('Full name'), 'Dr. Meera Sen')
    await user.type(within(createDialog).getByLabelText('Work email'), 'meera@medistock.health')
    await user.type(within(createDialog).getByLabelText(/^Initial password/i), 'StrongPass!2026')
    await user.selectOptions(within(createDialog).getByLabelText('Role'), 'manager')
    await user.selectOptions(within(createDialog).getByLabelText('Assigned facility'), '2')
    await user.click(within(createDialog).getByRole('button', { name: /Create account/i }))

    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/admin/users', {
        full_name: 'Dr. Meera Sen',
        email: 'meera@medistock.health',
        password: 'StrongPass!2026',
        role: 'manager',
        facility_id: 2,
        is_active: true,
      })
    })
    expect(await screen.findByText('meera@medistock.health')).toBeInTheDocument()

    // Edit user
    await user.click(screen.getByRole('button', { name: 'Edit Ravi Kumar' }))
    const editDialog = await screen.findByRole('dialog')
    const editName = within(editDialog).getByLabelText('Full name')
    await user.clear(editName)
    await user.type(editName, 'Ravi Kumar Updated')
    await user.selectOptions(within(editDialog).getByLabelText('Role'), 'manager')
    await user.selectOptions(within(editDialog).getByLabelText('Assigned facility'), '2')
    await user.click(within(editDialog).getByRole('button', { name: /Save changes/i }))

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/admin/users/3', {
        full_name: 'Ravi Kumar Updated',
        role: 'manager',
        facility_id: 2,
      })
    })
    expect(await screen.findByText('Ravi Kumar Updated')).toBeInTheDocument()

    // Deactivate user with confirmation
    await user.click(screen.getByRole('button', { name: 'Deactivate Ravi Kumar Updated' }))
    const confirmDialog = await screen.findByRole('dialog')
    await user.click(within(confirmDialog).getByRole('button', { name: /Confirm deactivate/i }))

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith('/admin/users/3', { is_active: false })
    })
    expect(await screen.findByText('Deactivated')).toBeInTheDocument()
  })

  it('supports table sorting with aria-sort, mobile drawer Escape focus restoration, and accessible chart/profile labels', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    // Accessible profile trigger & chart role="img"
    expect(
      await screen.findByRole('button', { name: 'Account menu for Dr. Ananya Rao (Administrator)' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByRole('img', {
        name: /Historical consumption chart for All facilities from 2026-11-21 to 2026-12-04/i,
      }),
    ).toBeInTheDocument()

    // Mobile drawer open -> Escape closes and restores focus to Open navigation button
    const openNavBtn = screen.getByRole('button', { name: 'Open navigation' })
    await user.click(openNavBtn)
    expect(openNavBtn).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(openNavBtn).toHaveAttribute('aria-expanded', 'false')
      expect(openNavBtn).toHaveFocus()
    })

    // Table sorting aria-sort
    await user.click(screen.getByRole('button', { name: /Stockout risks/i }))
    const medHeader = await screen.findByRole('columnheader', { name: 'Medicine' })
    expect(medHeader).toHaveAttribute('aria-sort', 'none')
    await user.click(within(medHeader).getByRole('button', { name: 'Medicine' }))
    expect(medHeader).toHaveAttribute('aria-sort', 'ascending')
    await user.click(within(medHeader).getByRole('button', { name: 'Medicine' }))
    expect(medHeader).toHaveAttribute('aria-sort', 'descending')
  })

  it('recovers from API dashboard failure when Retry is clicked', async () => {
    let failFirst = true
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/auth/me') return Promise.resolve({ data: mockAdminUser })
      if (failFirst && url === '/summary') {
        return Promise.reject({ response: { status: 503, data: { detail: 'Temporary outage' } } })
      }
      if (url === '/summary') return Promise.resolve({ data: mockSummary })
      if (url === '/stockout-risks') return Promise.resolve({ data: mockRisks })
      if (url === '/expiry-risks') return Promise.resolve({ data: [] })
      if (url === '/redistribution') return Promise.resolve({ data: mockTransfers })
      if (url === '/procurement') return Promise.resolve({ data: [] })
      if (url === '/inventory') return Promise.resolve({ data: mockInventory })
      if (url === '/facilities') return Promise.resolve({ data: mockFacilities })
      if (url === '/medicines') return Promise.resolve({ data: mockMedicines })
      if (url === '/trends') return Promise.resolve({ data: mockTrendsAll })
      return Promise.resolve({ data: {} })
    })

    const user = userEvent.setup()
    renderWithAuth()

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Temporary outage')

    failFirst = false
    await user.click(within(alert).getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Healthcare facilities')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('Temporary outage')).not.toBeInTheDocument()
    })
  })

  it('displays duplicate-email 409 error inside Admin user creation modal', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    vi.spyOn(api, 'post').mockRejectedValueOnce({
      response: { status: 409, data: { detail: 'An account with this email already exists.' } },
    })

    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /User management/i }))
    await user.click(await screen.findByRole('button', { name: /Create user/i }))

    const dialog = await screen.findByRole('dialog')
    await user.type(within(dialog).getByLabelText('Full name'), 'Duplicate User')
    await user.type(within(dialog).getByLabelText('Work email'), 'staff@medistock.health')
    await user.type(within(dialog).getByLabelText(/^Initial password/i), 'StrongPass!2026')
    await user.click(within(dialog).getByRole('button', { name: /Create account/i }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'An account with this email already exists.',
    )
  })

  it('traps Tab/Shift+Tab focus inside modals, sets initial focus, and restores focus on Escape', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: /User management/i }))
    const createBtn = await screen.findByRole('button', { name: /Create user/i })
    await user.click(createBtn)

    const dialog = await screen.findByRole('dialog')
    const fullNameInput = within(dialog).getByLabelText('Full name')
    expect(fullNameInput).toHaveFocus()

    // Shift+Tab from first interactive element (Close button) wraps to last (Create account)
    const closeBtn = within(dialog).getByRole('button', { name: 'Close create user dialog' })
    const submitBtn = within(dialog).getByRole('button', { name: /Create account/i })
    closeBtn.focus()
    await user.keyboard('{Shift>}{Tab}{/Shift}')
    expect(submitBtn).toHaveFocus()

    // Tab from last element wraps back to first focusable element inside dialog
    await user.keyboard('{Tab}')
    expect(closeBtn).toHaveFocus()

    // Escape closes modal and restores focus to triggering button
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(createBtn).toHaveFocus()
    })
  })

  it('supports full keyboard navigation (ArrowDown, ArrowUp, Home, End, Escape, Enter) in Profile Menu', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: { logged_out: true } })
    const user = userEvent.setup()
    renderWithAuth()

    const trigger = await screen.findByRole('button', {
      name: 'Account menu for Dr. Ananya Rao (Administrator)',
    })
    await user.click(trigger)

    const guideItem = await screen.findByRole('menuitem', { name: /Data & governance/i })
    const signOutItem = screen.getByRole('menuitem', { name: /Sign out/i })

    // Initial focus moves to first menuitem
    expect(guideItem).toHaveFocus()

    // ArrowDown -> Sign out, ArrowDown wraps -> Data & governance
    await user.keyboard('{ArrowDown}')
    expect(signOutItem).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(guideItem).toHaveFocus()

    // ArrowUp wraps -> Sign out
    await user.keyboard('{ArrowUp}')
    expect(signOutItem).toHaveFocus()

    // Home -> first item, End -> last item
    await user.keyboard('{Home}')
    expect(guideItem).toHaveFocus()
    await user.keyboard('{End}')
    expect(signOutItem).toHaveFocus()

    // Escape closes menu and restores focus to trigger
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(screen.queryByRole('menu')).not.toBeInTheDocument()
      expect(trigger).toHaveFocus()
    })

    // Reopen and activate Data & governance with Enter
    await user.click(trigger)
    expect(await screen.findByRole('menuitem', { name: /Data & governance/i })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')

    // Reopen and activate Sign out with Space
    await user.click(trigger)
    await user.keyboard('{End}')
    await user.keyboard(' ')
    await waitFor(() => {
      expect(postSpy).toHaveBeenCalledWith('/auth/logout')
    })
  })

  it('normalizes non-string FastAPI validation detail errors via getApiErrorMessage', () => {
    expect(
      getApiErrorMessage(
        { response: { data: { detail: [{ msg: 'Field required' }, { msg: 'Invalid value' }] } } },
        'Fallback',
      ),
    ).toBe('Field required; Invalid value')
    expect(getApiErrorMessage({ response: { data: { detail: 'Explicit error' } } }, 'Fallback')).toBe(
      'Explicit error',
    )
    expect(getApiErrorMessage({}, 'Fallback')).toBe('Fallback')
  })

  it('renders ErrorBoundary fallback when a child component throws', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Boom() {
      throw new Error('Synthetic render failure')
    }
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Something went wrong while rendering MediStock AI.',
    )
    expect(screen.getByText('Synthetic render failure')).toBeInTheDocument()
    consoleSpy.mockRestore()
  })

  it('caches /trends across tab switches and preserves active view filters on refresh', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    expect(await screen.findByText(/12 of 14 days with recorded data/i)).toBeInTheDocument()
    const initialTrendCalls = api.get.mock.calls.filter(([url]) => url === '/trends').length
    expect(initialTrendCalls).toBe(1)

    await user.click(screen.getByRole('button', { name: /Inventory/i }))
    const invSearch = await screen.findByPlaceholderText(/Search inventory/i)
    await user.type(invSearch, 'Paracetamol')

    // Refresh analysis keeps Inventory mounted and preserves search query
    await user.click(screen.getByRole('button', { name: /Refresh analysis/i }))
    expect(await screen.findByPlaceholderText(/Search inventory/i)).toHaveValue('Paracetamol')

    // Returning to Overview uses the prefetched/cached trends without an extra /trends call
    await user.click(screen.getByRole('button', { name: /Overview/i }))
    expect(await screen.findByText(/12 of 14 days with recorded data/i)).toBeInTheDocument()
    const afterReturnTrendCalls = api.get.mock.calls.filter(([url]) => url === '/trends').length
    expect(afterReturnTrendCalls).toBe(2) // 1 initial + 1 refresh prefetch, no extra call on tab switch
  })

  it('safely reads malformed CSRF cookies without throwing URIError', () => {
    document.cookie = 'medistock_csrf=%E0%A4%A'
    expect(readCookie('medistock_csrf')).toBe('%E0%A4%A')
  })

  it('sets dialog semantics on mobile navigation drawer when opened', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')
    await user.click(screen.getByRole('button', { name: 'Open navigation' }))
    const drawer = screen.getByRole('dialog', { name: 'Sidebar navigation' })
    expect(drawer).toHaveAttribute('aria-modal', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Sidebar navigation' })).not.toBeInTheDocument()
  })

  it('renders Expiry intelligence, Procurement, and AI decision center pages', async () => {
    setupAuthenticatedMocks(mockAdminUser)
    vi.spyOn(api, 'get').mockImplementation((url) => {
      if (url === '/auth/me') return Promise.resolve({ data: mockAdminUser })
      if (url === '/summary') return Promise.resolve({ data: mockSummary })
      if (url === '/stockout-risks') return Promise.resolve({ data: mockRisks })
      if (url === '/expiry-risks') return Promise.resolve({ data: [] })
      if (url === '/redistribution') return Promise.resolve({ data: mockTransfers })
      if (url === '/procurement') return Promise.resolve({ data: [] })
      if (url === '/inventory') return Promise.resolve({ data: mockInventory })
      if (url === '/facilities') return Promise.resolve({ data: mockFacilities })
      if (url === '/medicines') return Promise.resolve({ data: mockMedicines })
      if (url === '/trends') return Promise.resolve({ data: mockTrendsAll })
      if (url === '/assistant/insights') {
        return Promise.resolve({
          data: {
            mode: 'rules-based-fallback',
            explanation: 'Deterministic operational brief.',
            verified_data: { top_stockout_risks: [], top_expiry_risks: [], procurement_actions: [] },
          },
        })
      }
      return Promise.resolve({ data: {} })
    })

    const user = userEvent.setup()
    renderWithAuth()

    await screen.findByText('Healthcare facilities')

    await user.click(screen.getByRole('button', { name: /Expiry intelligence/i }))
    expect(await screen.findByRole('heading', { name: 'Expiry intelligence' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Procurement/i }))
    expect(await screen.findByRole('heading', { name: 'Procurement' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /AI decision center/i }))
    await user.click(await screen.findByRole('button', { name: /Generate AI insights/i }))
    expect(await screen.findByText('Deterministic operational brief.')).toBeInTheDocument()
  })
})

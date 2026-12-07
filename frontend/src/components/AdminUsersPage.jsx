import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Plus, ShieldAlert, UserCheck, UserX, X } from 'lucide-react'
import { createAdminUser, fetchAdminUsers, getApiErrorMessage, updateAdminUser } from '../api'
import { useAuth } from '../context/AuthContext'
import { ErrorBanner, FacilitySelect, ModalDialog, SearchBox, Table } from './ui'

const ROLE_LABELS = {
  admin: 'Admin',
  manager: 'Hospital Manager',
  staff: 'Staff',
}

function formatDate(iso) {
  if (!iso) return 'Never'
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return '—'
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default function AdminUsersPage({ facilities, cachedUsers = null, onUsersChange }) {
  const { user: currentUser, isAdmin } = useAuth()
  const [users, setUsers] = useState(() => cachedUsers || [])
  const [loading, setLoading] = useState(!cachedUsers)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [facilityFilter, setFacilityFilter] = useState('all')

  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'staff',
    facility_id: facilities[0] ? String(facilities[0].id) : '',
  })
  const [showCreatePwd, setShowCreatePwd] = useState(false)
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const [editTarget, setEditTarget] = useState(null)
  const [editForm, setEditForm] = useState({ full_name: '', role: 'staff', facility_id: '' })

  const [confirmDeactivate, setConfirmDeactivate] = useState(null)

  const roleFilterId = useId()
  const createNameId = useId()
  const createEmailId = useId()
  const createPwdId = useId()
  const createRoleId = useId()
  const createFacId = useId()
  const editNameId = useId()
  const editRoleId = useId()
  const editFacId = useId()

  const loadUsers = useCallback(async ({ force = false } = {}) => {
    if (!isAdmin) return
    if (!force && cachedUsers) {
      setUsers(cachedUsers)
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await fetchAdminUsers()
      setUsers(data)
      onUsersChange?.(data)
    } catch (e) {
      setError(getApiErrorMessage(e, 'Failed to load user directory.'))
    } finally {
      setLoading(false)
    }
  }, [isAdmin, cachedUsers, onUsersChange])

  useEffect(() => {
    loadUsers()
  }, [loadUsers])

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase()
    return users.filter((u) => {
      const roleOk = roleFilter === 'all' || u.role === roleFilter
      const facOk =
        facilityFilter === 'all' || String(u.facility_id ?? '') === facilityFilter
      const textOk =
        !q || `${u.full_name} ${u.email} ${u.facility_name || ''}`.toLowerCase().includes(q)
      return roleOk && facOk && textOk
    })
  }, [users, query, roleFilter, facilityFilter])

  if (!isAdmin) {
    return (
      <section className="card panel" role="alert">
        <div className="empty">
          <ShieldAlert size={20} aria-hidden="true" />
          <span>Access denied. Administrator privileges are required to manage users.</span>
        </div>
      </section>
    )
  }

  function openCreateModal() {
    setFormError('')
    setShowCreatePwd(false)
    setCreateForm({
      full_name: '',
      email: '',
      password: '',
      role: 'staff',
      facility_id: facilities[0] ? String(facilities[0].id) : '',
    })
    setCreateOpen(true)
  }

  function closeCreateModal() {
    setCreateOpen(false)
    setShowCreatePwd(false)
    setCreateForm((prev) => ({ ...prev, password: '' }))
  }

  async function handleCreateSubmit(e) {
    e.preventDefault()
    setFormError('')
    if (createForm.full_name.trim().length < 2) {
      setFormError('Full name must be at least 2 characters.')
      return
    }
    if (!createForm.email.trim().includes('@')) {
      setFormError('Please enter a valid email address.')
      return
    }
    if (createForm.password.length < 8) {
      setFormError('Initial password must be at least 8 characters.')
      return
    }
    if (createForm.role !== 'admin' && !createForm.facility_id) {
      setFormError('Facility assignment is required for Hospital Manager and Staff accounts.')
      return
    }

    setSubmitting(true)
    try {
      const created = await createAdminUser({
        full_name: createForm.full_name.trim(),
        email: createForm.email.trim(),
        password: createForm.password,
        role: createForm.role,
        facility_id: createForm.role === 'admin' ? null : Number(createForm.facility_id),
        is_active: true,
      })
      const nextUsers = [created, ...users]
      setUsers(nextUsers)
      onUsersChange?.(nextUsers)
      setCreateForm((prev) => ({ ...prev, password: '' }))
      setCreateOpen(false)
      setSuccess(`Account created for ${created.full_name} (${ROLE_LABELS[created.role] || created.role}).`)
    } catch (err) {
      setFormError(
        getApiErrorMessage(err, 'Could not create user. Check inputs and try again.'),
      )
    } finally {
      setSubmitting(false)
    }
  }

  function openEditModal(target) {
    setFormError('')
    setEditTarget(target)
    setEditForm({
      full_name: target.full_name,
      role: target.role,
      facility_id: target.facility_id
        ? String(target.facility_id)
        : facilities[0]
          ? String(facilities[0].id)
          : '',
    })
  }

  async function handleEditSubmit(e) {
    e.preventDefault()
    if (!editTarget) return
    setFormError('')
    if (editForm.full_name.trim().length < 2) {
      setFormError('Full name must be at least 2 characters.')
      return
    }
    if (editForm.role !== 'admin' && !editForm.facility_id) {
      setFormError('Facility assignment is required for Hospital Manager and Staff accounts.')
      return
    }

    setSubmitting(true)
    try {
      const updated = await updateAdminUser(editTarget.id, {
        full_name: editForm.full_name.trim(),
        role: editForm.role,
        facility_id: editForm.role === 'admin' ? null : Number(editForm.facility_id),
      })
      const nextUsers = users.map((u) => (u.id === updated.id ? updated : u))
      setUsers(nextUsers)
      onUsersChange?.(nextUsers)
      setEditTarget(null)
      setSuccess(`Updated account details for ${updated.full_name}.`)
    } catch (err) {
      setFormError(getApiErrorMessage(err, 'Could not update user account.'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleActive(target, nextActive) {
    setSubmitting(true)
    setError('')
    try {
      const updated = await updateAdminUser(target.id, { is_active: nextActive })
      const nextUsers = users.map((u) => (u.id === updated.id ? updated : u))
      setUsers(nextUsers)
      onUsersChange?.(nextUsers)
      setConfirmDeactivate(null)
      setSuccess(
        nextActive
          ? `Reactivated account for ${updated.full_name}.`
          : `Deactivated account for ${updated.full_name} and revoked active sessions.`,
      )
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not update account status.'))
      setConfirmDeactivate(null)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="card panel" aria-labelledby="admin-users-heading">
      <div className="panel-head">
        <div>
          <h2 id="admin-users-heading">User &amp; Role Administration</h2>
          <p>Provision accounts, assign facility scope, and manage active clinical access.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={openCreateModal}>
          <Plus size={15} aria-hidden="true" /> Create user
        </button>
      </div>

      <ErrorBanner message={error} onRetry={() => loadUsers({ force: true })} />

      {success && (
        <div className="success-banner" role="status">
          <CheckCircle2 size={18} aria-hidden="true" />
          <span>{success}</span>
          <button type="button" onClick={() => setSuccess('')} aria-label="Dismiss message">
            Dismiss
          </button>
        </div>
      )}

      <div className="toolbar">
        <SearchBox query={query} setQuery={setQuery} label="Search users by name or email" />
        <div className="toolbar-filters">
          <label htmlFor={roleFilterId} className="sr-only">
            Filter by role
          </label>
          <select
            id={roleFilterId}
            className="select"
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
          >
            <option value="all">All roles</option>
            <option value="admin">Admin</option>
            <option value="manager">Hospital Manager</option>
            <option value="staff">Staff</option>
          </select>
          <FacilitySelect
            value={facilityFilter}
            onChange={setFacilityFilter}
            facilities={facilities}
            label="Filter users by facility"
          />
          <span className="result-count" aria-live="polite">{filteredUsers.length} users</span>
        </div>
      </div>

      {loading ? (
        <div className="loading" role="status">
          <div className="spinner" aria-hidden="true" />
          Loading user directory…
        </div>
      ) : (
        <Table
          rows={filteredUsers}
          empty="No user accounts match these filters."
          columns={[
            { key: 'full_name', label: 'Full name', render: (u) => <b>{u.full_name}</b> },
            { key: 'email', label: 'Email' },
            {
              key: 'role',
              label: 'Role',
              render: (u) => (
                <span className={`badge ${u.role === 'admin' ? 'watch' : 'healthy'}`}>
                  {ROLE_LABELS[u.role] || u.role}
                </span>
              ),
            },
            {
              key: 'facility_name',
              label: 'Assigned facility',
              render: (u) => u.facility_name || (u.role === 'admin' ? 'Network-wide' : 'Unassigned'),
            },
            {
              key: 'is_active',
              label: 'Status',
              render: (u) => (
                <span className={`badge ${u.is_active ? 'healthy' : 'critical'}`}>
                  {u.is_active ? 'Active' : 'Deactivated'}
                </span>
              ),
            },
            {
              key: 'created_at',
              label: 'Created',
              render: (u) => formatDate(u.created_at),
            },
            {
              key: 'last_login_at',
              label: 'Last login',
              render: (u) => formatDate(u.last_login_at),
            },
            {
              key: 'actions',
              label: 'Actions',
              render: (u) => {
                const isSelf = currentUser?.id === u.id
                return (
                  <div className="table-actions">
                    <button
                      type="button"
                      className="btn-secondary-sm"
                      onClick={() => openEditModal(u)}
                      aria-label={`Edit ${u.full_name}`}
                    >
                      Edit
                    </button>
                    {u.is_active ? (
                      <button
                        type="button"
                        className="reject"
                        disabled={isSelf || submitting}
                        title={isSelf ? 'You cannot deactivate your own account' : 'Deactivate account'}
                        onClick={() => setConfirmDeactivate(u)}
                        aria-label={`Deactivate ${u.full_name}`}
                      >
                        <UserX size={13} aria-hidden="true" /> Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="approve"
                        disabled={submitting}
                        onClick={() => handleToggleActive(u, true)}
                        aria-label={`Activate ${u.full_name}`}
                      >
                        <UserCheck size={13} aria-hidden="true" /> Activate
                      </button>
                    )}
                  </div>
                )
              },
            },
          ]}
        />
      )}

      <ModalDialog
        open={createOpen}
        onClose={closeCreateModal}
        labelledBy="create-user-title"
      >
        <div className="panel-head">
          <div>
            <h2 id="create-user-title">Create User Account</h2>
            <p>Provision a new authenticated user with role and facility scope.</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close create user dialog"
            onClick={closeCreateModal}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {formError && (
          <div className="error-banner" role="alert">
            <AlertTriangle size={16} aria-hidden="true" />
            <span>{formError}</span>
          </div>
        )}

        <form onSubmit={handleCreateSubmit} className="login-form" noValidate>
          <div className="form-group">
            <label htmlFor={createNameId}>Full name</label>
            <input
              id={createNameId}
              type="text"
              required
              value={createForm.full_name}
              onChange={(e) => setCreateForm({ ...createForm, full_name: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label htmlFor={createEmailId}>Work email</label>
            <input
              id={createEmailId}
              type="email"
              required
              value={createForm.email}
              onChange={(e) => setCreateForm({ ...createForm, email: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label htmlFor={createPwdId}>Initial password (min 8 characters)</label>
            <div className="password-field">
              <input
                id={createPwdId}
                type={showCreatePwd ? 'text' : 'password'}
                required
                value={createForm.password}
                onChange={(e) => setCreateForm({ ...createForm, password: e.target.value })}
              />
              <button
                type="button"
                className="password-toggle"
                aria-label={showCreatePwd ? 'Hide initial password' : 'Show initial password'}
                aria-pressed={showCreatePwd}
                onClick={() => setShowCreatePwd((p) => !p)}
              >
                {showCreatePwd ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor={createRoleId}>Role</label>
            <select
              id={createRoleId}
              className="select full-select"
              value={createForm.role}
              onChange={(e) => setCreateForm({ ...createForm, role: e.target.value })}
            >
              <option value="staff">Staff (Read-only facility access)</option>
              <option value="manager">Hospital Manager (Facility approvals)</option>
              <option value="admin">Admin (Network-wide &amp; user admin)</option>
            </select>
          </div>

          {createForm.role !== 'admin' && (
            <div className="form-group">
              <label htmlFor={createFacId}>Assigned facility</label>
              <select
                id={createFacId}
                className="select full-select"
                value={createForm.facility_id}
                onChange={(e) => setCreateForm({ ...createForm, facility_id: e.target.value })}
              >
                {facilities.map((f) => (
                  <option key={f.id} value={String(f.id)}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn-secondary" onClick={closeCreateModal}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={submitting}>
              {submitting ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        labelledBy="edit-user-title"
      >
        {editTarget && (
          <>
            <div className="panel-head">
              <div>
                <h2 id="edit-user-title">Edit User Account</h2>
                <p>{editTarget.email}</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close edit user dialog"
                onClick={() => setEditTarget(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            {formError && (
              <div className="error-banner" role="alert">
                <AlertTriangle size={16} aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleEditSubmit} className="login-form" noValidate>
              <div className="form-group">
                <label htmlFor={editNameId}>Full name</label>
                <input
                  id={editNameId}
                  type="text"
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                />
              </div>

              <div className="form-group">
                <label htmlFor={editRoleId}>Role</label>
                <select
                  id={editRoleId}
                  className="select full-select"
                  value={editForm.role}
                  onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                >
                  <option value="staff">Staff</option>
                  <option value="manager">Hospital Manager</option>
                  <option value="admin">Admin</option>
                </select>
              </div>

              {editForm.role !== 'admin' && (
                <div className="form-group">
                  <label htmlFor={editFacId}>Assigned facility</label>
                  <select
                    id={editFacId}
                    className="select full-select"
                    value={editForm.facility_id}
                    onChange={(e) => setEditForm({ ...editForm, facility_id: e.target.value })}
                  >
                    {facilities.map((f) => (
                      <option key={f.id} value={String(f.id)}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setEditTarget(null)}>
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={submitting}>
                  {submitting ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </>
        )}
      </ModalDialog>

      <ModalDialog
        open={Boolean(confirmDeactivate)}
        onClose={() => setConfirmDeactivate(null)}
        labelledBy="deactivate-title"
      >
        {confirmDeactivate && (
          <>
            <div className="panel-head">
              <div>
                <h2 id="deactivate-title">Confirm Account Deactivation</h2>
                <p>Immediate session revocation</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close confirmation dialog"
                onClick={() => setConfirmDeactivate(null)}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <p className="confirm-copy">
              Are you sure you want to deactivate <b>{confirmDeactivate.full_name}</b> (
              {confirmDeactivate.email})? All active sessions for this user will be revoked
              immediately.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setConfirmDeactivate(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={submitting}
                onClick={() => handleToggleActive(confirmDeactivate, false)}
              >
                {submitting ? 'Deactivating…' : 'Confirm deactivate'}
              </button>
            </div>
          </>
        )}
      </ModalDialog>
    </section>
  )
}

import { useId, useState } from 'react'
import { AlertTriangle, Eye, EyeOff, HeartPulse, Lock, ShieldCheck } from 'lucide-react'
import { useAuth } from '../context/AuthContext'

export default function LoginPage() {
  const { login, sessionMessage } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')

  const emailId = useId()
  const passwordId = useId()

  async function handleSubmit(e) {
    e.preventDefault()
    const trimmedEmail = email.trim()
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid work email address.')
      return
    }
    if (!password) {
      setError('Please enter your password.')
      return
    }

    setSubmitting(true)
    setError('')
    try {
      await login(trimmedEmail, password)
    } catch (err) {
      setError(
        err.response?.data?.detail ||
          'Sign in failed. Verify your credentials and backend connection.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  const displayError = error || sessionMessage

  return (
    <div className="login-shell">
      <div className="login-panel">
        <aside className="login-aside">
          <div className="login-brand">
            <div className="login-brand-mark" aria-hidden="true">
              <HeartPulse size={24} />
            </div>
            <div>
              <strong>MediStock AI</strong>
              <span>Healthcare Supply Intelligence</span>
            </div>
          </div>

          <h1>Clinical inventory visibility and safe redistribution.</h1>
          <p className="login-lead">
            Predict medicine shortages, monitor batch expiry risk, and review facility-scoped
            redistribution and procurement recommendations with full auditability.
          </p>

          <ul className="login-highlights">
            <li>
              <ShieldCheck size={18} aria-hidden="true" />
              <span>Role-based access control across Admin, Hospital Manager, and Staff roles.</span>
            </li>
            <li>
              <Lock size={18} aria-hidden="true" />
              <span>HttpOnly session security with server-side session revocation.</span>
            </li>
          </ul>
        </aside>

        <main className="login-card-wrap">
          <section className="login-card card" aria-labelledby="signin-heading">
            <div className="login-card-head">
              <span className="eyebrow">ENTERPRISE ACCESS</span>
              <h2 id="signin-heading">Sign in to MediStock AI</h2>
              <p>Use your administrator-provisioned healthcare network credentials.</p>
            </div>

            {displayError && (
              <div className="error-banner" role="alert">
                <AlertTriangle size={18} aria-hidden="true" />
                <span>{displayError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="login-form">
              <div className="form-group">
                <label htmlFor={emailId}>Work email</label>
                <input
                  id={emailId}
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="name@hospital.org"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label htmlFor={passwordId}>Password</label>
                <div className="password-field">
                  <input
                    id={passwordId}
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                  >
                    {showPassword ? (
                      <EyeOff size={17} aria-hidden="true" />
                    ) : (
                      <Eye size={17} aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary full login-submit"
                disabled={submitting}
              >
                {submitting ? 'Signing in…' : 'Sign In'}
              </button>
            </form>

            <div className="admin-notice" role="note">
              <Lock size={15} aria-hidden="true" />
              <span>
                Accounts are provisioned and managed by the network administrator. Public
                self-registration is disabled.
              </span>
            </div>
          </section>
        </main>
      </div>
    </div>
  )
}

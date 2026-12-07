import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { fetchMe, loginApi, logoutApi, setUnauthorizedHandler } from '../api'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [hydrating, setHydrating] = useState(true)
  const [sessionMessage, setSessionMessage] = useState('')

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser((prev) => {
        if (prev) {
          setSessionMessage('Your session has expired. Please sign in again.')
        }
        return null
      })
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    let active = true
    async function hydrate() {
      try {
        const me = await fetchMe()
        if (active) {
          setUser(me)
          setSessionMessage('')
        }
      } catch {
        if (active) {
          setUser(null)
        }
      } finally {
        if (active) {
          setHydrating(false)
        }
      }
    }
    hydrate()
    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (email, password) => {
    setSessionMessage('')
    const res = await loginApi(email, password)
    setUser(res.user)
    return res.user
  }, [])

  const logout = useCallback(async () => {
    try {
      await logoutApi()
    } catch {
      // Clear local session state even if server session already expired
    } finally {
      setUser(null)
      setSessionMessage('')
    }
  }, [])

  const role = user?.role || ''
  const value = useMemo(
    () => ({
      user,
      hydrating,
      sessionMessage,
      login,
      logout,
      isAdmin: role === 'admin',
      canApproveTransfers: role === 'admin' || role === 'manager',
    }),
    [user, hydrating, sessionMessage, login, logout, role],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return ctx
}

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  api,
  fetchTrends,
  readCookie,
  runSimulation,
  setUnauthorizedHandler,
  submitTransferDecision,
} from '../api'

describe('api client interceptors & parameter serialization', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    setUnauthorizedHandler(null)
    document.cookie = 'medistock_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT'
  })

  it('attaches X-CSRF-Token on mutating requests and skips it on GET', () => {
    document.cookie = 'medistock_csrf=csrf%2Dtoken%2D123'
    expect(readCookie('medistock_csrf')).toBe('csrf-token-123')

    const reqHandler = api.interceptors.request.handlers[0].fulfilled
    const postCfg = reqHandler({ method: 'post', headers: {} })
    expect(postCfg.headers['X-CSRF-Token']).toBe('csrf-token-123')

    const getCfg = reqHandler({ method: 'get', headers: {} })
    expect(getCfg.headers['X-CSRF-Token']).toBeUndefined()
  })

  it('triggers onUnauthorized for 401 on protected routes but ignores /auth/login and /auth/me', async () => {
    const onUnauth = vi.fn()
    setUnauthorizedHandler(onUnauth)
    const errHandler = api.interceptors.response.handlers[0].rejected

    await expect(
      errHandler({ response: { status: 401 }, config: { url: '/auth/me' } }),
    ).rejects.toBeDefined()
    expect(onUnauth).not.toHaveBeenCalled()

    await expect(
      errHandler({ response: { status: 401 }, config: { url: '/auth/login' } }),
    ).rejects.toBeDefined()
    expect(onUnauth).not.toHaveBeenCalled()

    await expect(
      errHandler({ response: { status: 401 }, config: { url: '/summary' } }),
    ).rejects.toBeDefined()
    expect(onUnauth).toHaveBeenCalledTimes(1)
  })

  it('serializes facility_id and proposalId parameters cleanly', async () => {
    const getSpy = vi.spyOn(api, 'get').mockResolvedValue({ data: {} })
    const postSpy = vi.spyOn(api, 'post').mockResolvedValue({ data: {} })

    await fetchTrends(7, 'all')
    expect(getSpy).toHaveBeenCalledWith('/trends', { params: { days: 7 } })

    await fetchTrends(30, '2')
    expect(getSpy).toHaveBeenCalledWith('/trends', { params: { days: 30, facility_id: 2 } })

    await runSimulation({ demand_multiplier: '1.5', extra_supplier_delay_days: '3', facility_id: 'all' })
    expect(postSpy).toHaveBeenCalledWith('/simulate', {
      demand_multiplier: 1.5,
      extra_supplier_delay_days: 3,
    })

    await submitTransferDecision('prop/1 2', 'approve', 'Urgent')
    expect(postSpy).toHaveBeenCalledWith('/transfers/prop%2F1%202/decision', {
      decision: 'approve',
      notes: 'Urgent',
    })
  })
})

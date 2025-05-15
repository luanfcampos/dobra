import { getToken, clearAuth } from './auth.ts'
import type { MappedError } from './errors.ts'
import { mapProblem } from './errors.ts'

const API_BASE = '/v1'

interface RequestOptions extends RequestInit {
  idempotencyKey?: string
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, application/problem+json',
    ...(options.headers as Record<string, string>),
  }

  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  })

  if (response.status === 401) {
    clearAuth()
    throw { type: 'unauthorized', status: 401 }
  }

  const contentType = response.headers.get('content-type') ?? ''

  if (!response.ok) {
    let problem: { type: string; title: string; status: number; detail: string; instance: string } | null = null
    let retryAfter: number | undefined

    const retryAfterHeader = response.headers.get('retry-after')
    if (retryAfterHeader) {
      retryAfter = parseInt(retryAfterHeader, 10)
    }

    if (contentType.includes('application/problem+json') || contentType.includes('application/json')) {
      try {
        problem = await response.json()
      } catch {
        problem = null
      }
    }

    if (problem) {
      const mapped = mapProblem(problem, { retryAfter })
      throw mapped
    }

    const mapped = mapProblem(null, {
      isNonJson: true,
      status: response.status,
    })
    throw mapped
  }

  if (response.status === 204) {
    return undefined as T
  }

  return response.json()
}

export const api = {
  async login(clientId: string, clientSecret: string) {
    return request<{ access_token: string; expires_in: number }>('/auth/token', {
      method: 'POST',
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
    })
  },

  getAccounts() {
    return request<{ items: Array<{ id: string; status: string; balanceCents: number; dailyLimitCents: number; createdAt: string }> }>('/accounts')
  },

  getKeys(accountId: string) {
    return request<{ items: Array<{ key: string; type: string; createdAt: string }> }>(`/accounts/${accountId}/keys`)
  },

  createAccount() {
    return request<{ id: string; status: string; balanceCents: number; dailyLimitCents: number; createdAt: string }>('/accounts', {
      method: 'POST',
    })
  },

  createKey(accountId: string, type: string, key?: string) {
    return request<{ key: string; type: string; createdAt: string }>(`/accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ type, key }),
    })
  },

  getStatement(accountId: string, cursor?: string, limit = 20) {
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    params.set('limit', String(limit))
    return request<{
      items: Array<{
        id: number
        transferId: string
        direction: 'D' | 'C'
        amountCents: number
        balanceAfterCents: number
        createdAt: string
        type: 'DEPOSIT' | 'TRANSFER' | 'REFUND'
        description: string | null
        originalId: string | null
        refundableCents: number | null
      }>
      nextCursor: string | null
    }>(`/accounts/${accountId}/statement?${params}`)
  },

  transfer(idempotencyKey: string, body: { key: string; amountCents: number; description?: string }) {
    return request<{ id: string; type: string; amountCents: number; createdAt: string }>('/transfers', {
      method: 'POST',
      body: JSON.stringify(body),
      idempotencyKey,
    })
  },

  refund(idempotencyKey: string, transferId: string, amountCents: number) {
    return request<{ id: string; type: string; amountCents: number; createdAt: string }>(`/transfers/${transferId}/refunds`, {
      method: 'POST',
      body: JSON.stringify({ amountCents }),
      idempotencyKey,
    })
  },

  testDeposit(idempotencyKey: string, body: { accountId: string; amountCents: number }) {
    return request<{ id: string; type: string; amountCents: number; createdAt: string }>('/deposits', {
      method: 'POST',
      body: JSON.stringify(body),
      idempotencyKey,
    })
  },
}
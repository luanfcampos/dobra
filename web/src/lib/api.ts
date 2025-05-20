import { getToken, clearAuth } from './auth.ts'
import type { MappedError, Problem } from './errors.ts'
import { mapProblem } from './errors.ts'

const API_BASE = '/v1'

export type AccountStatus = 'ACTIVE' | 'BLOCKED'
export type KeyType = 'EMAIL' | 'PHONE' | 'RANDOM'
export type MovementType = 'DEPOSIT' | 'TRANSFER' | 'REFUND'

export interface Account {
  id: string
  status: AccountStatus
  balanceCents: number
  dailyLimitCents: number
}

export interface AccountKey {
  key: string
  type: KeyType
  createdAt: string
}

export interface StatementItem {
  id: number
  transferId: string
  direction: 'D' | 'C'
  amountCents: number
  balanceAfterCents: number
  createdAt: string
  type: MovementType
  description: string | null
  originalId: string | null
  refundableCents: number | null
}

export interface StatementPage {
  items: StatementItem[]
  nextCursor: string | null
}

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

  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    })
  } catch {
    throw mapProblem(null, { isNetworkError: true })
  }

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? ''
    let problem: Problem | null = null
    if (contentType.includes('application/problem+json') || contentType.includes('application/json')) {
      try {
        problem = await response.json() as Problem
      } catch {
        problem = null
      }
    }

    if (response.status === 401) {
      clearAuth()
      if (path === '/auth/token') {
        throw { message: 'Credenciais inválidas. Confira client_id e client_secret.', action: 'field' } satisfies MappedError
      }
      throw { message: 'Sessão expirada. Entre novamente.', action: 'login' } satisfies MappedError
    }

    const retryAfterHeader = response.headers.get('retry-after')
    const parsedRetryAfter = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : undefined
    const retryAfter = Number.isFinite(parsedRetryAfter) ? parsedRetryAfter : undefined

    if (problem) {
      throw mapProblem(problem, { retryAfter })
    }

    throw mapProblem(null, {
      isNonJson: true,
      status: response.status,
    })
  }

  if (response.status === 204) {
    return undefined as T
  }

  return response.json() as Promise<T>
}

export const api = {
  async login(clientId: string, clientSecret: string) {
    return request<{ access_token: string; expires_in: number }>('/auth/token', {
      method: 'POST',
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
    })
  },

  getAccounts() {
    return request<{ items: Account[] }>('/accounts')
  },

  getKeys(accountId: string) {
    return request<{ items: AccountKey[] }>(`/accounts/${accountId}/keys`)
  },

  createAccount() {
    return request<Account>('/accounts', {
      method: 'POST',
      body: '{}',
    })
  },

  createKey(accountId: string, type: 'EMAIL' | 'PHONE', key: string) {
    return request<{ key: string; type: KeyType }>(`/accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ type, key }),
    })
  },

  createRandomKey(accountId: string) {
    return request<{ key: string; type: KeyType }>(`/accounts/${accountId}/keys`, {
      method: 'POST',
      body: JSON.stringify({ type: 'RANDOM' }),
    })
  },

  getStatement(accountId: string, cursor?: string, limit = 20) {
    const params = new URLSearchParams()
    if (cursor) params.set('cursor', cursor)
    params.set('limit', String(limit))
    return request<StatementPage>(`/accounts/${accountId}/statement?${params}`)
  },

  transfer(idempotencyKey: string, body: { fromAccountId: string; toKey: string; amountCents: number; description?: string }) {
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
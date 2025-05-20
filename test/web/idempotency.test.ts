import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAuth, setToken } from '../../web/src/lib/auth.ts'
import { api } from '../../web/src/lib/api.ts'
import { mapProblem } from '../../web/src/lib/errors.ts'
import {
  classifyPaymentError,
  discardPending,
  keyForRequest,
  readPending,
  requestSignature,
  savePending,
} from '../../web/src/lib/idempotency.ts'

const problem = (reason: string, status = 422) => ({
  type: `urn:dobra:problem:${reason}`, title: '', status, detail: '', instance: '',
})

class MemoryStorage {
  data = new Map<string, string>()
  getItem(key: string) { return this.data.get(key) ?? null }
  setItem(key: string, value: string) { this.data.set(key, value) }
  removeItem(key: string) { this.data.delete(key) }
  dump() { return JSON.stringify([...this.data.entries()]) }
}

const transferRequest = {
  kind: 'transfer' as const,
  body: {
    fromAccountId: '00000000-0000-4000-8000-000000000001',
    toKey: 'ana@example.invalid',
    amountCents: 2590,
    description: 'Almoço',
  },
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

test('key cycle keeps the key for the same data and rotates it when data changes or is discarded', () => {
  const first = keyForRequest(null, transferRequest)
  assert.match(first.idempotencyKey, UUID_V4)
  assert.equal(first.signature, requestSignature(transferRequest))

  const same = keyForRequest(first, transferRequest)
  assert.equal(same.idempotencyKey, first.idempotencyKey)

  const changedAmount = keyForRequest(first, { ...transferRequest, body: { ...transferRequest.body, amountCents: 2591 } })
  assert.notEqual(changedAmount.idempotencyKey, first.idempotencyKey)
  const changedKey = keyForRequest(first, { ...transferRequest, body: { ...transferRequest.body, toKey: 'bia@example.invalid' } })
  assert.notEqual(changedKey.idempotencyKey, first.idempotencyKey)
  const changedDescription = keyForRequest(first, { ...transferRequest, body: { ...transferRequest.body, description: 'Jantar' } })
  assert.notEqual(changedDescription.idempotencyKey, first.idempotencyKey)
  const changedAccount = keyForRequest(first, { ...transferRequest, body: { ...transferRequest.body, fromAccountId: '00000000-0000-4000-8000-000000000002' } })
  assert.notEqual(changedAccount.idempotencyKey, first.idempotencyKey)

  const discarded = keyForRequest(null, transferRequest)
  assert.notEqual(discarded.idempotencyKey, first.idempotencyKey)
})

test('key cycle distinguishes refunds and test deposits and their targets', () => {
  const refund = { kind: 'refund' as const, transferId: 'transfer-a', body: { amountCents: 500 } }
  const otherRefund = { kind: 'refund' as const, transferId: 'transfer-b', body: { amountCents: 500 } }
  assert.notEqual(requestSignature(refund), requestSignature(otherRefund))
  const deposit = { kind: 'test-deposit' as const, body: { accountId: 'account-a', amountCents: 1000 } }
  const otherDeposit = { kind: 'test-deposit' as const, body: { accountId: 'account-b', amountCents: 1000 } }
  assert.notEqual(requestSignature(deposit), requestSignature(otherDeposit))
  assert.notEqual(requestSignature(refund), requestSignature(deposit))
})

test('pending operation is stored per client without credentials and can be discarded', () => {
  const storage = new MemoryStorage()
  const clientId = '11111111-1111-4111-8111-111111111111'
  const otherClient = '22222222-2222-4222-8222-222222222222'
  const pending = { ...transferRequest, idempotencyKey: keyForRequest(null, transferRequest).idempotencyKey }

  assert.equal(readPending(storage, clientId), null)
  assert.equal(savePending(storage, clientId, pending), true)
  assert.deepEqual(readPending(storage, clientId), pending)
  assert.equal(readPending(storage, otherClient), null)
  const raw = storage.dump()
  assert.ok(!raw.includes(clientId), 'raw client id must not be stored')
  assert.ok(!raw.includes('token'), 'token must not be stored')
  assert.ok(!raw.includes('secret'), 'secret must not be stored')
  const stored = storage.getItem([...storage.data.keys()][0] ?? '') ?? ''
  assert.deepEqual(JSON.parse(stored), pending)

  discardPending(storage, clientId)
  assert.equal(readPending(storage, clientId), null)
})

test('corrupt or malformed pending storage is ignored and cleared', () => {
  const storage = new MemoryStorage()
  const clientId = '11111111-1111-4111-8111-111111111111'
  savePending(storage, clientId, { ...transferRequest, idempotencyKey: 'key-1' })
  const storageKey = [...storage.data.keys()][0] ?? ''
  storage.setItem(storageKey, '{not-json')
  assert.equal(readPending(storage, clientId), null)
  assert.equal(storage.getItem(storageKey), null)

  storage.setItem(storageKey, JSON.stringify({ kind: 'transfer', idempotencyKey: 'key-2', body: { amountCents: -1 } }))
  assert.equal(readPending(storage, clientId), null)
})

test('saving pending reports storage failures instead of throwing', () => {
  const storage = {
    getItem: () => null,
    setItem: () => { throw new Error('quota exceeded') },
    removeItem: () => {},
  }
  const clientId = '11111111-1111-4111-8111-111111111111'
  const pending = { ...transferRequest, idempotencyKey: keyForRequest(null, transferRequest).idempotencyKey }
  assert.equal(savePending(storage, clientId, pending), false)
})

test('classifies unknown outcomes, login continuation, statement check and known failures', () => {
  assert.equal(classifyPaymentError(mapProblem(null, { isNetworkError: true })), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem(null, { isTimeout: true })), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem(problem('operation-busy', 409))), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem(problem('internal-error', 500))), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem({ ...problem('weird', 500), type: 'urn:dobra:problem:weird' })), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem(null, { isNonJson: true, status: 502 })), 'retry-same-key')
  assert.equal(classifyPaymentError(mapProblem(problem('unauthorized', 401))), 'keep-pending-login')
  assert.equal(classifyPaymentError(mapProblem(problem('idempotency-key-reused', 422))), 'discard-and-check-statement')
  assert.equal(classifyPaymentError(mapProblem(problem('http-429', 429), { retryAfter: 30 })), 'wait-rate-limit')
  for (const reason of [
    'insufficient-funds', 'daily-limit-exceeded', 'key-not-found', 'same-account', 'account-blocked',
    'invalid-input', 'http-400', 'account-not-found', 'transfer-not-found', 'refund-expired',
    'already-refunded', 'refund-exceeds-remaining', 'not-refundable', 'key-already-registered', 'forbidden',
  ]) {
    assert.equal(classifyPaymentError(mapProblem(problem(reason))), 'known-failure', reason)
  }
})

test('payment API 401 keeps unauthorized type for pending classification', async t => {
  clearAuth()
  t.after(() => clearAuth())
  setToken('token-1', 900)
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async () => new Response(JSON.stringify({
    type: 'urn:dobra:problem:unauthorized', title: 'Unauthorized', status: 401,
    detail: 'Credenciais inválidas ou ausentes.', instance: 'urn:uuid:00000000-0000-0000-0000-000000000000',
  }), { status: 401, headers: { 'content-type': 'application/problem+json' } })

  await assert.rejects(
    () => api.transfer('key-1', transferRequest.body),
    (error: unknown) => {
      const classified = classifyPaymentError(error as ReturnType<typeof mapProblem>)
      assert.equal(classified, 'keep-pending-login')
      return true
    },
  )
})

test('payment request timeout maps to an unknown outcome and sends an abort signal', async t => {
  clearAuth()
  t.after(() => clearAuth())
  setToken('token-1', 900)
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let sawSignal = false
  globalThis.fetch = async (_input, init) => {
    sawSignal = Boolean(init?.signal)
    throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })
  }

  await assert.rejects(
    () => api.transfer('key-1', transferRequest.body),
    (error: unknown) => {
      const mapped = error as ReturnType<typeof mapProblem>
      assert.equal(mapped.kind, 'timeout')
      assert.equal(classifyPaymentError(mapped), 'retry-same-key')
      return true
    },
  )
  assert.equal(sawSignal, true)
})

test('network failure during payment keeps the pending body and reuses the same key on retry', async t => {
  clearAuth()
  t.after(() => clearAuth())
  setToken('token-2', 900)
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  let attempts = 0
  let retriedKey: string | null = null
  globalThis.fetch = async (_input, init) => {
    attempts += 1
    if (attempts === 1) throw new TypeError('Failed to fetch')
    retriedKey = new Headers(init?.headers).get('Idempotency-Key')
    return new Response(JSON.stringify({ id: 'transfer-1', type: 'TRANSFER', amountCents: 2590, createdAt: '2025-05-20T12:00:00.000Z' }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    })
  }

  const storage = new MemoryStorage()
  const clientId = '11111111-1111-4111-8111-111111111111'
  const cycle = keyForRequest(null, transferRequest)
  await assert.rejects(
    () => api.transfer(cycle.idempotencyKey, transferRequest.body),
    (error: unknown) => {
      const mapped = error as ReturnType<typeof mapProblem>
      assert.equal(mapped.kind, 'network')
      assert.equal(classifyPaymentError(mapped), 'retry-same-key')
      savePending(storage, clientId, { ...transferRequest, idempotencyKey: cycle.idempotencyKey })
      return true
    },
  )
  const pending = readPending(storage, clientId)
  assert.ok(pending && pending.kind === 'transfer')
  const retried = keyForRequest(pending, transferRequest)
  assert.equal(retried.idempotencyKey, cycle.idempotencyKey)
  await api.transfer(pending.idempotencyKey, pending.body)
  assert.equal(retriedKey, cycle.idempotencyKey)
  assert.equal(attempts, 2)
})

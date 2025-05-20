import type { MappedError } from './errors.ts'

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface TransferPayment {
  kind: 'transfer'
  body: { fromAccountId: string; toKey: string; amountCents: number; description?: string }
}

export interface RefundPayment {
  kind: 'refund'
  transferId: string
  body: { amountCents: number }
}

export interface TestDepositPayment {
  kind: 'test-deposit'
  body: { accountId: string; amountCents: number }
}

export type PaymentRequest = TransferPayment | RefundPayment | TestDepositPayment

export type PendingTransfer = TransferPayment & { idempotencyKey: string }
export type PendingRefund = RefundPayment & { idempotencyKey: string }
export type PendingTestDeposit = TestDepositPayment & { idempotencyKey: string }
export type PendingOperation = PendingTransfer | PendingRefund | PendingTestDeposit

export type PaymentErrorClass =
  | 'retry-same-key'
  | 'keep-pending-login'
  | 'discard-and-check-statement'
  | 'wait-rate-limit'
  | 'known-failure'

const KNOWN_FAILURES = new Set([
  'urn:dobra:problem:insufficient-funds',
  'urn:dobra:problem:daily-limit-exceeded',
  'urn:dobra:problem:key-not-found',
  'urn:dobra:problem:same-account',
  'urn:dobra:problem:account-blocked',
  'urn:dobra:problem:invalid-input',
  'urn:dobra:problem:http-400',
  'urn:dobra:problem:account-not-found',
  'urn:dobra:problem:transfer-not-found',
  'urn:dobra:problem:refund-expired',
  'urn:dobra:problem:already-refunded',
  'urn:dobra:problem:refund-exceeds-remaining',
  'urn:dobra:problem:not-refundable',
  'urn:dobra:problem:key-already-registered',
  'urn:dobra:problem:forbidden',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function onlyKeys(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key))
}

function validateRequest(value: Record<string, unknown>): PaymentRequest | null {
  const body = value.body
  if (!isRecord(body)) return null

  if (value.kind === 'transfer') {
    if (!onlyKeys(value, ['kind', 'body']) || !onlyKeys(body, ['fromAccountId', 'toKey', 'amountCents', 'description'])) return null
    if (!isNonEmptyString(body.fromAccountId) || !isNonEmptyString(body.toKey) || !isCents(body.amountCents)) return null
    if (body.description !== undefined && typeof body.description !== 'string') return null
    return {
      kind: 'transfer',
      body: {
        fromAccountId: body.fromAccountId,
        toKey: body.toKey,
        amountCents: body.amountCents,
        ...(body.description !== undefined ? { description: body.description } : {}),
      },
    }
  }

  if (value.kind === 'refund') {
    if (!onlyKeys(value, ['kind', 'transferId', 'body']) || !onlyKeys(body, ['amountCents'])) return null
    if (!isNonEmptyString(value.transferId) || !isCents(body.amountCents)) return null
    return { kind: 'refund', transferId: value.transferId, body: { amountCents: body.amountCents } }
  }

  if (value.kind === 'test-deposit') {
    if (!onlyKeys(value, ['kind', 'body']) || !onlyKeys(body, ['accountId', 'amountCents'])) return null
    if (!isNonEmptyString(body.accountId) || !isCents(body.amountCents)) return null
    return { kind: 'test-deposit', body: { accountId: body.accountId, amountCents: body.amountCents } }
  }

  return null
}

function validatePending(value: unknown): PendingOperation | null {
  if (!isRecord(value) || !isNonEmptyString(value.idempotencyKey)) return null
  const { idempotencyKey, ...requestValue } = value
  const request = validateRequest(requestValue)
  if (!request) return null
  return { ...request, idempotencyKey } as PendingOperation
}

export function requestSignature(request: PaymentRequest): string {
  if (request.kind === 'transfer') {
    return JSON.stringify(['transfer', request.body.fromAccountId, request.body.toKey, request.body.amountCents, request.body.description ?? ''])
  }
  if (request.kind === 'refund') {
    return JSON.stringify(['refund', request.transferId, request.body.amountCents])
  }
  return JSON.stringify(['test-deposit', request.body.accountId, request.body.amountCents])
}

function pendingMatchesRequest(pending: PendingOperation, request: PaymentRequest): boolean {
  if (pending.kind !== request.kind) return false
  if (pending.kind === 'refund' && request.kind === 'refund') {
    if (pending.transferId !== request.transferId) return false
  }
  return requestSignature({ ...request }) === requestSignature({
    kind: pending.kind,
    body: pending.body,
    ...(pending.kind === 'refund' && request.kind === 'refund' ? { transferId: pending.transferId } : {}),
  } as PaymentRequest)
}

export interface KeyCycleState {
  idempotencyKey: string
  signature: string
}

export function keyForRequest(existing: KeyCycleState | PendingOperation | null, request: PaymentRequest): KeyCycleState {
  const signature = requestSignature(request)
  if (existing && typeof existing.idempotencyKey === 'string' && existing.idempotencyKey) {
    if ('signature' in existing && existing.signature === signature) {
      return { idempotencyKey: existing.idempotencyKey, signature }
    }
    if ('kind' in existing && pendingMatchesRequest(existing, request)) {
      return { idempotencyKey: existing.idempotencyKey, signature }
    }
  }
  return { idempotencyKey: crypto.randomUUID(), signature }
}

function clientStorageKey(clientId: string): string {
  let hash = 0xcbf29ce484222325n
  for (let index = 0; index < clientId.length; index += 1) {
    hash ^= BigInt(clientId.charCodeAt(index))
    hash = BigInt.asUintN(64, hash * 0x100000001b3n)
  }
  return `dobra.pending.${hash.toString(16)}`
}

export function getSessionStorage(): StorageLike | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    return sessionStorage
  } catch {
    return null
  }
}

export function readPending(storage: StorageLike, clientId: string): PendingOperation | null {
  if (!clientId) return null
  const storageKey = clientStorageKey(clientId)
  let raw: string | null
  try {
    raw = storage.getItem(storageKey)
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    const pending = validatePending(parsed)
    if (pending) return pending
  } catch {
    // fall through to clear corrupt entry
  }
  try {
    storage.removeItem(storageKey)
  } catch {
    // ignore storage errors
  }
  return null
}

export function savePending(storage: StorageLike, clientId: string, pending: PendingOperation): boolean {
  if (!clientId) return false
  const valid = validatePending(pending)
  if (!valid) return false
  try {
    storage.setItem(clientStorageKey(clientId), JSON.stringify(valid))
    return true
  } catch {
    return false
  }
}

export function discardPending(storage: StorageLike, clientId: string): void {
  if (!clientId) return
  try {
    storage.removeItem(clientStorageKey(clientId))
  } catch {
    // ignore storage errors
  }
}

export function classifyPaymentError(error: MappedError | null | undefined): PaymentErrorClass {
  if (!error) return 'retry-same-key'
  if (error.type === 'urn:dobra:problem:unauthorized') return 'keep-pending-login'
  if (error.type === 'urn:dobra:problem:idempotency-key-reused') return 'discard-and-check-statement'
  if (error.type === 'urn:dobra:problem:http-429' || error.retryAfter !== undefined) return 'wait-rate-limit'
  if (error.type && KNOWN_FAILURES.has(error.type)) return 'known-failure'
  return 'retry-same-key'
}

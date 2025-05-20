import { api, type Account, type StatementItem } from './api.ts'
import type { MappedError } from './errors.ts'
import type { RefundPayment } from './idempotency.ts'
import { formatAmount, parseAmount } from './money.ts'

export interface RefundContext {
  accounts: Account[]
  sourceAccountId: string
  item: StatementItem | null
}

export async function fetchRefundContext(transferId: string): Promise<RefundContext> {
  const accountsResult = await api.getAccounts()
  const accounts = accountsResult.items
  let sourceAccountId = ''
  let item: StatementItem | null = null
  outer: for (const account of accounts) {
    let cursor: string | undefined
    for (;;) {
      const page = await api.getStatement(account.id, cursor, 100)
      const match = page.items.find(entry =>
        entry.transferId === transferId && entry.direction === 'C' && entry.type === 'TRANSFER')
      if (match) {
        sourceAccountId = account.id
        item = match
        break outer
      }
      if (!page.nextCursor) break
      cursor = page.nextCursor
    }
  }
  return { accounts, sourceAccountId, item }
}

export async function fetchRefundRemaining(transferId: string): Promise<number | null> {
  try {
    const context = await fetchRefundContext(transferId)
    return context.item?.refundableCents ?? null
  } catch {
    return null
  }
}

export function isRefundable(item: Pick<StatementItem, 'refundableCents'> | null | undefined): boolean {
  return Boolean(item && item.refundableCents !== null && item.refundableCents > 0)
}

export function canOfferRefund(
  item: Pick<StatementItem, 'type' | 'direction' | 'refundableCents'> | null | undefined,
): boolean {
  return Boolean(item && item.type === 'TRANSFER' && item.direction === 'C' && isRefundable(item))
}

export function validateRefundAmount(input: string, remainingCents: number): { cents: number; error?: string } {
  const parsed = parseAmount(input)
  if (parsed.error) return { cents: 0, error: parsed.error }
  if (parsed.cents > remainingCents) {
    return { cents: 0, error: `O valor excede o restante devolvível (${formatAmount(remainingCents)}).` }
  }
  return { cents: parsed.cents }
}

export function buildRefundPayment(transferId: string, amountCents: number): RefundPayment {
  return { kind: 'refund', transferId, body: { amountCents } }
}

export function refundRemainingAfter(remainingCents: number, refundCents: number): number {
  const left = remainingCents - refundCents
  return left > 0 ? left : 0
}

const AVAILABILITY_ERRORS = new Set([
  'urn:dobra:problem:refund-expired',
  'urn:dobra:problem:already-refunded',
  'urn:dobra:problem:refund-exceeds-remaining',
  'urn:dobra:problem:not-refundable',
])

export function isRefundAvailabilityError(error: MappedError | null | undefined): boolean {
  return Boolean(error?.type && AVAILABILITY_ERRORS.has(error.type))
}

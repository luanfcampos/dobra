import type { StatementItem } from './api.ts'
import type { MappedError } from './errors.ts'
import type { RefundPayment } from './idempotency.ts'
import { formatAmount, parseAmount } from './money.ts'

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

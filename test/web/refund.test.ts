import assert from 'node:assert/strict'
import test from 'node:test'
import type { StatementItem } from '../../web/src/lib/api.ts'
import { mapProblem } from '../../web/src/lib/errors.ts'
import {
  buildRefundPayment,
  canOfferRefund,
  isRefundable,
  isRefundAvailabilityError,
  refundRemainingAfter,
  validateRefundAmount,
} from '../../web/src/lib/refund.ts'

function item(overrides: Partial<StatementItem> = {}): StatementItem {
  return {
    id: 1,
    transferId: 'transfer-1',
    direction: 'C',
    amountCents: 10000,
    balanceAfterCents: 10000,
    createdAt: '2025-05-20T12:00:00.000Z',
    type: 'TRANSFER',
    description: 'Aluguel',
    originalId: null,
    refundableCents: 10000,
    ...overrides,
  }
}

test('offers refund only when refundableCents is positive', () => {
  assert.equal(isRefundable(item({ refundableCents: 1 })), true)
  assert.equal(isRefundable(item({ refundableCents: 10000 })), true)
  assert.equal(isRefundable(item({ refundableCents: 0 })), false)
  assert.equal(isRefundable(item({ refundableCents: null })), false)
  assert.equal(isRefundable(item({ type: 'DEPOSIT', refundableCents: null })), false)
  assert.equal(isRefundable(item({ type: 'REFUND', refundableCents: null })), false)
})

test('validates partial and total refunds against the remaining amount without floats', () => {
  assert.deepEqual(validateRefundAmount('25,90', 10000), { cents: 2590 })
  assert.deepEqual(validateRefundAmount('100,00', 10000), { cents: 10000 })
  assert.deepEqual(validateRefundAmount('100.00', 10000), { cents: 10000 })
  assert.deepEqual(validateRefundAmount('0,01', 1), { cents: 1 })

  const over = validateRefundAmount('100,01', 10000)
  assert.equal(over.cents, 0)
  assert.match(over.error ?? '', /excede o restante devolvível/)
  assert.match(over.error ?? '', /R\$ 100,00/)

  for (const invalid of ['0', '0,00', '-1,00', '1,234', 'abc', '']) {
    const result = validateRefundAmount(invalid, 10000)
    assert.equal(result.cents, 0, invalid)
    assert.ok(result.error, invalid)
  }
  const huge = validateRefundAmount('999999999999999999999,99', 10000)
  assert.equal(huge.cents, 0)
  assert.ok(huge.error)
})

test('builds a refund payment and computes the remaining amount after a refund', () => {
  assert.deepEqual(buildRefundPayment('transfer-abc', 2590), {
    kind: 'refund',
    transferId: 'transfer-abc',
    body: { amountCents: 2590 },
  })
  assert.equal(refundRemainingAfter(10000, 2590), 7410)
  assert.equal(refundRemainingAfter(10000, 10000), 0)
  assert.equal(refundRemainingAfter(100, 500), 0)
})

test('recognizes refund availability errors that require explaining and refreshing the statement', () => {
  for (const reason of ['refund-expired', 'already-refunded', 'refund-exceeds-remaining', 'not-refundable']) {
    assert.equal(isRefundAvailabilityError(mapProblem({
      type: `urn:dobra:problem:${reason}`, title: '', status: 422, detail: '', instance: '',
    })), true, reason)
  }
  assert.equal(isRefundAvailabilityError(mapProblem({
    type: 'urn:dobra:problem:account-blocked', title: '', status: 422, detail: '', instance: '',
  })), false)
  assert.equal(isRefundAvailabilityError(null), false)
})

test('offers refund only for a received transfer with a positive refundable amount', () => {
  assert.equal(canOfferRefund(item()), true)
  assert.equal(canOfferRefund(item({ refundableCents: 0 })), false)
  assert.equal(canOfferRefund(item({ refundableCents: null })), false)
  assert.equal(canOfferRefund(item({ direction: 'D' })), false)
  assert.equal(canOfferRefund(item({ type: 'DEPOSIT', refundableCents: 100 })), false)
  assert.equal(canOfferRefund(item({ type: 'REFUND', refundableCents: 100 })), false)
  assert.equal(canOfferRefund(null), false)
})

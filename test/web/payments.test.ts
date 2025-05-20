import assert from 'node:assert/strict'
import test from 'node:test'
import type { PendingOperation } from '../../web/src/lib/idempotency.ts'
import { mapProblem } from '../../web/src/lib/errors.ts'
import {
  amountInputFromCents,
  completedFromPending,
  errorTitle,
  kindLabel,
  mappingForUnknown,
  paymentSuccessNote,
  paymentTitle,
  type PaymentReceipt,
} from '../../web/src/lib/payments.ts'

const receipt: PaymentReceipt = {
  id: 'movement-1',
  type: 'TRANSFER',
  amountCents: 2590,
  createdAt: '2025-05-20T12:00:00.000Z',
}

test('formats cents back into an amount input without floats', () => {
  assert.equal(amountInputFromCents(2590), '25,90')
  assert.equal(amountInputFromCents(5), '0,05')
  assert.equal(amountInputFromCents(100000), '1000,00')
})

test('maps payment titles, labels and unknown outcomes', () => {
  assert.equal(kindLabel('transfer'), 'Transferência')
  assert.equal(kindLabel('refund'), 'Devolução')
  assert.equal(kindLabel('test-deposit'), 'Depósito de teste')
  assert.equal(paymentTitle('transfer'), 'Transferência concluída')
  assert.equal(paymentTitle('refund'), 'Devolução concluída')
  assert.equal(paymentTitle('test-deposit'), 'Depósito concluído')
  assert.equal(paymentSuccessNote('test-deposit'), 'Depósito de teste concluído.')
  assert.equal(errorTitle(mapProblem(null, { isNetworkError: true })), 'Sem conexão')
  assert.equal(errorTitle(mapProblem(null, { isTimeout: true })), 'Erro')
  assert.equal(mappingForUnknown(mapProblem(null, { isNetworkError: true })), 'Sem conexão. A operação pode ter sido concluída.')
  assert.equal(mappingForUnknown(mapProblem(null, { isTimeout: true })), 'Tempo esgotado. A operação pode ter sido concluída.')
  assert.match(mappingForUnknown(null), /A operação pode ter sido concluída\.$/)
})

test('builds a full receipt from any pending operation, including on another screen', () => {
  const transfer: PendingOperation = {
    kind: 'transfer',
    idempotencyKey: 'key-1',
    body: { fromAccountId: 'account-1234', toKey: 'ana@example.invalid', amountCents: 2590, description: 'Almoço' },
  }
  assert.deepEqual(completedFromPending(transfer, receipt, { typedKey: 'Ana@example.invalid' }), {
    receipt,
    kind: 'transfer',
    accountId: 'account-1234',
    typedKey: 'Ana@example.invalid',
    description: 'Almoço',
    remainingAfter: null,
  })
  assert.equal(completedFromPending(transfer, receipt).typedKey, 'ana@example.invalid')

  const refund: PendingOperation = {
    kind: 'refund',
    idempotencyKey: 'key-2',
    transferId: 'transfer-9999',
    body: { amountCents: 1000 },
  }
  assert.deepEqual(completedFromPending(refund, receipt, { remainingAfter: 5000 }), {
    receipt,
    kind: 'refund',
    transferId: 'transfer-9999',
    remainingAfter: 5000,
  })
  assert.equal(completedFromPending(refund, receipt).remainingAfter, null)

  const deposit: PendingOperation = {
    kind: 'test-deposit',
    idempotencyKey: 'key-3',
    body: { accountId: 'account-5678', amountCents: 1000 },
  }
  assert.deepEqual(completedFromPending(deposit, receipt), {
    receipt,
    kind: 'test-deposit',
    accountId: 'account-5678',
    remainingAfter: null,
  })
})

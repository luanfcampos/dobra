import assert from 'node:assert/strict'
import test from 'node:test'
import type { StatementItem } from '../../web/src/lib/api.ts'
import {
  formatStatementDate,
  mergeStatementItems,
  statementDescription,
  statementDirectionLabel,
  statementSignedAmount,
  statementTypeLabel,
} from '../../web/src/lib/statement.ts'

function entry(id: number, overrides: Partial<StatementItem> = {}): StatementItem {
  return {
    id,
    transferId: '00000000-0000-4000-8000-000000000000',
    direction: 'C',
    amountCents: 100,
    balanceAfterCents: 100,
    createdAt: '2025-05-17T12:00:00.000Z',
    type: 'DEPOSIT',
    description: null,
    originalId: null,
    refundableCents: null,
    ...overrides,
  }
}

test('formats statement dates in America/Sao_Paulo', () => {
  assert.equal(formatStatementDate('2025-05-18T01:30:00.000Z'), '17/05/2025 22:30')
  assert.equal(formatStatementDate('2025-01-01T02:05:00.000Z'), '31/12/2024 23:05')
  assert.equal(formatStatementDate('2025-05-17T12:00:00-03:00'), '17/05/2025 12:00')
  assert.equal(formatStatementDate('2025-05-17T03:00:00.000Z'), '17/05/2025 00:00')
  assert.equal(formatStatementDate('not-a-date'), '—')
})

test('labels movement types and directions', () => {
  assert.equal(statementTypeLabel('DEPOSIT'), 'Depósito')
  assert.equal(statementTypeLabel('TRANSFER'), 'Transferência')
  assert.equal(statementTypeLabel('REFUND'), 'Devolução')
  assert.equal(statementDirectionLabel('C'), 'Entrada')
  assert.equal(statementDirectionLabel('D'), 'Saída')
})

test('formats signed statement amounts from integer cents', () => {
  assert.equal(statementSignedAmount({ direction: 'C', amountCents: 2590 }), '+ R$ 25,90')
  assert.equal(statementSignedAmount({ direction: 'D', amountCents: 2590 }), '- R$ 25,90')
  assert.equal(
    statementSignedAmount({ direction: 'C', amountCents: Number.MAX_SAFE_INTEGER }),
    '+ R$ 90.071.992.547.409,91',
  )
})

test('falls back when a movement has no description', () => {
  assert.equal(statementDescription({ description: null }), 'Sem descrição')
  assert.equal(statementDescription({ description: '' }), 'Sem descrição')
  assert.equal(statementDescription({ description: 'Almoço' }), 'Almoço')
  const long = 'a'.repeat(140)
  assert.equal(statementDescription({ description: long }), long)
})

test('merges statement pages without repeating ids or mutating inputs', () => {
  const first = [entry(5), entry(4)]
  const second = [entry(4), entry(3), entry(2)]
  const merged = mergeStatementItems(first, second)
  assert.deepEqual(merged.map(item => item.id), [5, 4, 3, 2])
  assert.deepEqual(first.map(item => item.id), [5, 4])
  assert.deepEqual(second.map(item => item.id), [4, 3, 2])
  assert.deepEqual(mergeStatementItems([], second).map(item => item.id), [4, 3, 2])
})

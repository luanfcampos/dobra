import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAmount, formatAmountSigned } from '../../web/src/lib/money.ts'

test('formats integer cents in pt-BR', () => {
  assert.equal(formatAmount(0), 'R$ 0,00')
  assert.equal(formatAmount(5), 'R$ 0,05')
  assert.equal(formatAmount(2590), 'R$ 25,90')
  assert.equal(formatAmount(100000), 'R$ 1.000,00')
  assert.equal(formatAmount(-2590), '-R$ 25,90')
})

test('formats very large safe integers without losing digits', () => {
  assert.equal(formatAmount(Number.MAX_SAFE_INTEGER), 'R$ 90.071.992.547.409,91')
  assert.equal(formatAmount(-Number.MAX_SAFE_INTEGER), '-R$ 90.071.992.547.409,91')
})

test('formats signed amounts with an explicit sign only when non-zero', () => {
  assert.equal(formatAmountSigned(2590), '+ R$ 25,90')
  assert.equal(formatAmountSigned(-2590), '- R$ 25,90')
  assert.equal(formatAmountSigned(0), 'R$ 0,00')
  assert.equal(formatAmountSigned(Number.MAX_SAFE_INTEGER), '+ R$ 90.071.992.547.409,91')
})

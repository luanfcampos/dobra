import assert from 'node:assert/strict'
import test from 'node:test'
import { formatAmount, formatAmountSigned, parseAmount } from '../../web/src/lib/money.ts'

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

test('parses typed money into integer cents without floating point', () => {
  assert.deepEqual(parseAmount('25,90'), { cents: 2590 })
  assert.deepEqual(parseAmount(' 25,9 '), { cents: 2590 })
  assert.deepEqual(parseAmount('0,01'), { cents: 1 })
  assert.deepEqual(parseAmount('90071992547409,91'), { cents: Number.MAX_SAFE_INTEGER })
})

test('rejects zero, negative, more than two decimals and unsafe values', () => {
  for (const input of ['0', '0,00', '-1', '-25,90', '1,234', '1,2,3', 'abc', '']) {
    const result = parseAmount(input)
    assert.equal(result.cents, 0, `input ${JSON.stringify(input)}`)
    assert.ok(result.error, `input ${JSON.stringify(input)} must fail`)
  }
  const tooLarge = parseAmount('90071992547409,92')
  assert.equal(tooLarge.cents, 0)
  assert.ok(tooLarge.error)
  const muchTooLarge = parseAmount('999999999999999999999,99')
  assert.equal(muchTooLarge.cents, 0)
  assert.ok(muchTooLarge.error)
})

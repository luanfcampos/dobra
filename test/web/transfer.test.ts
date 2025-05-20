import assert from 'node:assert/strict'
import test from 'node:test'
import { mapProblem } from '../../web/src/lib/errors.ts'
import {
  buildTransferPayload,
  prepareDescription,
  transferErrorField,
  validateTransferKey,
} from '../../web/src/lib/transfer.ts'

test('normalizes email, phone and random destination keys', () => {
  assert.deepEqual(validateTransferKey(' Ana.Destino@Example.Invalid '), {
    ok: true,
    normalized: 'ana.destino@example.invalid',
  })
  assert.deepEqual(validateTransferKey('+000 (11) 9876-5432'), {
    ok: true,
    normalized: '+0001198765432',
  })
  const random = '698EC0AA-BEE2-4A12-A566-1B840B03D0E2'
  assert.deepEqual(validateTransferKey(random), { ok: true, normalized: random.toLowerCase() })
})

test('rejects malformed destination keys', () => {
  for (const input of ['', '   ', 'ana@example.com', '+5511987654321', 'not-a-key']) {
    const result = validateTransferKey(input)
    assert.equal(result.ok, false, `input ${JSON.stringify(input)}`)
  }
})

test('removes NUL characters from descriptions and enforces 140 characters', () => {
  assert.equal(prepareDescription('Almo\u0000ço\u0000').value, 'Almoço')
  const max = 'x'.repeat(140)
  assert.deepEqual(prepareDescription(max), { value: max })
  const over = prepareDescription('x'.repeat(141))
  assert.ok(over.error)
  const withNul = 'y'.repeat(140) + '\u0000'
  assert.deepEqual(prepareDescription(withNul), { value: 'y'.repeat(140) })
})

test('builds the transfer payload without NUL characters and omits an empty description', () => {
  assert.deepEqual(
    buildTransferPayload('account-id', 'ana@example.invalid', 2590, 'Almo\u0000ço'),
    { fromAccountId: 'account-id', toKey: 'ana@example.invalid', amountCents: 2590, description: 'Almoço' },
  )
  assert.deepEqual(
    buildTransferPayload('account-id', 'ana@example.invalid', 2590, '   '),
    { fromAccountId: 'account-id', toKey: 'ana@example.invalid', amountCents: 2590 },
  )
})

test('maps transfer errors to the field that must keep the typed value', () => {
  const problem = (type: string, status = 422) => ({
    type: `urn:dobra:problem:${type}`, title: '', status, detail: '', instance: '',
  })
  assert.equal(transferErrorField(mapProblem(problem('insufficient-funds'))), 'amount')
  assert.equal(transferErrorField(mapProblem(problem('daily-limit-exceeded'))), 'amount')
  assert.equal(transferErrorField(mapProblem(problem('key-not-found'))), 'key')
  assert.equal(transferErrorField(mapProblem(problem('same-account'))), 'key')
  assert.equal(transferErrorField(mapProblem(problem('account-blocked'))), null)
  assert.equal(transferErrorField(mapProblem(null, { isNetworkError: true })), null)
})

test('unknown problem reason reports the HTTP status', () => {
  const result = mapProblem({
    type: 'urn:dobra:problem:unknown-reason', title: '', status: 418, detail: '', instance: '',
  })
  assert.match(result.message, /418/)
})

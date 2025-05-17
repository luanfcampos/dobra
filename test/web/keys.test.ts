import assert from 'node:assert/strict'
import test from 'node:test'
import {
  EMAIL_KEY_ERROR,
  PHONE_KEY_ERROR,
  keyTypeLabel,
  validateEmailKey,
  validatePhoneKey,
} from '../../web/src/lib/keys.ts'

test('accepts and normalizes sandbox email keys', () => {
  assert.deepEqual(validateEmailKey('  Ana.Silva+1@Example.INVALID  '), {
    ok: true,
    normalized: 'ana.silva+1@example.invalid',
  })
})

test('rejects malformed emails and emails outside the sandbox domain', () => {
  const invalid = [
    '',
    'ana@example.com',
    'ana@example.invalid.br',
    '@example.invalid',
    'ana@',
    'ana silva@example.invalid',
    '.ana@example.invalid',
    'ana..silva@example.invalid',
    'ana@example.invalid.',
  ]
  for (const value of invalid) {
    assert.deepEqual(validateEmailKey(value), { ok: false, message: EMAIL_KEY_ERROR }, value)
  }
})

test('enforces the 77-character limit on sandbox emails', () => {
  const suffix = '@example.invalid'
  const longest = 'a'.repeat(77 - suffix.length) + suffix
  assert.equal(longest.length, 77)
  assert.deepEqual(validateEmailKey(longest), { ok: true, normalized: longest })
  assert.deepEqual(validateEmailKey('a'.repeat(78 - suffix.length) + suffix), {
    ok: false,
    message: EMAIL_KEY_ERROR,
  })
})

test('accepts and normalizes phone keys with +000 and ten digits', () => {
  assert.deepEqual(validatePhoneKey('+0001198765432'), {
    ok: true,
    normalized: '+0001198765432',
  })
  assert.deepEqual(validatePhoneKey('  +000 (11) 9876-5432  '), {
    ok: true,
    normalized: '+0001198765432',
  })
})

test('rejects phone keys without +000, wrong digit count, letters or too long', () => {
  const invalid = [
    '',
    '+5511987654321',
    '0001198765432',
    '+000119876543',
    '+00011987654321',
    '+000abcdefghij',
    '+000 (11) 9876-543a',
    '+000' + ' '.repeat(20) + '1198765432',
  ]
  for (const value of invalid) {
    assert.deepEqual(validatePhoneKey(value), { ok: false, message: PHONE_KEY_ERROR }, value)
  }
})

test('labels key types for display', () => {
  assert.equal(keyTypeLabel('EMAIL'), 'E-mail')
  assert.equal(keyTypeLabel('PHONE'), 'Telefone')
  assert.equal(keyTypeLabel('RANDOM'), 'Aleatória')
})

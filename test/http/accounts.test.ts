import assert from 'node:assert/strict'
import test from 'node:test'
import { SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { fixture } from '../fixture.ts'

test('creates zeroed customer accounts from authorized tokens only', async t => {
  const { app, login, key } = await fixture(t)
  const headers = await login('accounts:write', 'accounts:read')
  const url = '/v1/accounts'
  const created = await app.inject({ method: 'POST', url, headers, payload: {} })
  assert.equal(created.statusCode, 201)
  const account = created.json()
  assert.deepEqual(account, { id: account.id, balanceCents: 0, dailyLimitCents: 100000, status: 'ACTIVE' })
  const path = url + '/' + account.id
  assert.equal(created.headers.location, path)
  assert.deepEqual((await app.inject({ url: path, headers })).json(), account)
  for (const field of ['kind', 'clientId', 'status', 'balanceCents', 'scopes']) {
    const result = await app.inject({ method: 'POST', url, headers, payload: { [field]: 'SYSTEM' } })
    assert.equal(result.statusCode, 400)
  }
  const reader = await login('accounts:read')
  assert.equal((await app.inject({ method: 'POST', url, headers: reader })).statusCode, 403)
  const expired = await new SignJWT({ scopes: ['accounts:read'] }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(randomUUID()).setIssuer('dobra').setAudience('dobra-api')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 901).setExpirationTime(Math.floor(Date.now() / 1000) - 1).sign(key)
  for (const authorization of ['', 'Bearer invalid', 'Bearer ' + expired]) {
    assert.equal((await app.inject({ url: path, headers: { authorization } })).statusCode, 401)
  }
})

test('normalizes simulated keys and enforces global uniqueness', async t => {
  const { app, login } = await fixture(t)
  async function register() {
    const headers = await login('accounts:write')
    const response = await app.inject({ method: 'POST', url: '/v1/accounts', headers })
    const url = response.headers.location + '/keys'
    return (payload: object) => app.inject({ method: 'POST', url, headers, payload })
  }
  const first = await register()
  const second = await register()
  const email = await first({ type: 'EMAIL', key: ' Ana@Example.invalid ' })
  assert.equal(email.statusCode, 201)
  assert.equal(email.json().key, 'ana@example.invalid')
  assert.equal((await second(email.json())).statusCode, 422)
  const phone = await first({ type: 'PHONE', key: '+000 (11) 2345-6789' })
  assert.equal(phone.json().key, '+0001123456789')
  assert.equal((await second(phone.json())).statusCode, 422)
  assert.match((await first({ type: 'RANDOM' })).json().key, /^[a-f0-9-]{36}$/)
  assert.equal((await first({ type: 'PHONE', key: '+551123456789' })).statusCode, 400)
  assert.equal((await first({ type: 'EMAIL', key: 'ana@other.invalid' })).statusCode, 400)
})

test('hides foreign accounts from reads and key registration', async t => {
  const { app, login } = await fixture(t)
  const owner = await login('accounts:write', 'accounts:read')
  const other = await login('accounts:write', 'accounts:read')
  const account = await app.inject({ method: 'POST', url: '/v1/accounts', headers: owner })
  const path = String(account.headers.location)
  for (const url of [path, '/v1/accounts/' + randomUUID()]) {
    const read = await app.inject({ url, headers: other })
    const write = await app.inject({
      method: 'POST', url: url + '/keys', headers: other,
      payload: { type: 'EMAIL', key: 'demo@example.invalid' },
    })
    for (const response of [read, write]) {
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().type, 'urn:dobra:problem:account-not-found')
      assert.equal(response.body.includes(account.json().id), false)
    }
  }
  const registered = await app.inject({
    method: 'POST', url: path + '/keys', headers: owner,
    payload: { type: 'EMAIL', key: 'demo@example.invalid' },
  })
  assert.equal(registered.statusCode, 201)
})

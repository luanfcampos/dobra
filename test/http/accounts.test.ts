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

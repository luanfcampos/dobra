import assert from 'node:assert/strict'
import test from 'node:test'
import { fixture } from '../fixture.ts'

test('requires admin and replays the original HTTP receipt', async t => {
  const { app, login } = await fixture(t)
  const customer = await login('accounts:write')
  const admin = await login('admin')
  const account = await app.inject({ method: 'POST', url: '/v1/accounts', headers: customer })
  const accountId = account.json().id
  const payload = { accountId, amountCents: 1200 }
  const route = { method: 'POST', url: '/v1/deposits', payload } as const
  const headers = { ...admin, 'idempotency-key': 'demo' }
  assert.equal((await app.inject({ ...route, headers: customer })).statusCode, 403)
  assert.equal((await app.inject({ ...route, headers: admin })).statusCode, 400)
  for (const key of ['', 'a'.repeat(256)]) {
    assert.equal((await app.inject({ ...route, headers: { ...admin, 'idempotency-key': key } })).statusCode, 400)
  }
  for (const amountCents of [0, -1, 0.5, 2 ** 53, '100']) {
    const response = await app.inject({ ...route, headers, payload: { accountId, amountCents } })
    assert.equal(response.statusCode, 400)
  }
  const unknown = await app.inject({ ...route, headers, payload: { ...payload, extra: true } })
  assert.equal(unknown.statusCode, 400)
  const first = await app.inject({ ...route, headers })
  assert.equal(first.statusCode, 201)
  assert.equal(first.headers.location, '/v1/transfers/' + first.json().id)
  assert.equal(first.json().type, 'DEPOSIT')
  assert.equal(first.json().amountCents, 1200)
  assert.equal(new Date(first.json().createdAt).toISOString(), first.json().createdAt)
  const replay = await app.inject({ ...route, headers, payload: { amountCents: 1200, accountId } })
  assert.equal(replay.statusCode, 201)
  assert.equal(replay.body, first.body)
  assert.equal(replay.headers.location, first.headers.location)
  const changed = await app.inject({ ...route, headers, payload: { accountId, amountCents: 1 } })
  assert.equal(changed.statusCode, 422)
  assert.equal(changed.json().type, 'urn:dobra:problem:idempotency-key-reused')
})

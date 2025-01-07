import assert from 'node:assert/strict'
import test from 'node:test'
import { jwtVerify } from 'jose'
import { fixture } from '../fixture.ts'
import { createClient } from '../../src/modules/auth/clients.ts'

test('issues scoped tokens and throttles repeated login attempts', async t => {
  const { owner, issue, key } = await fixture(t)
  const client = await createClient(owner, 'Demo', ['accounts:read'])
  const response = await issue(client)
  assert.equal(response.statusCode, 200)
  assert.equal(response.headers['cache-control'], 'no-store')
  const { payload } = await jwtVerify(response.json().access_token, key, {
    algorithms: ['HS256'], issuer: 'dobra', audience: 'dobra-api',
  })
  assert.equal(payload.sub, client.client_id)
  assert.deepEqual(payload.scopes, ['accounts:read'])
  assert.equal(Number(payload.exp) - Number(payload.iat), 900)
  const bad = { ...client, client_secret: 'invalid' }
  for (let i = 0; i < 9; i++) {
    const failure = await issue(bad)
    assert.equal(failure.statusCode, 401)
    assert.equal(failure.headers['cache-control'], 'no-store')
  }
  const limited = await issue(bad)
  assert.equal(limited.statusCode, 429)
  assert.ok(Number(limited.headers['retry-after']) > 0)
})

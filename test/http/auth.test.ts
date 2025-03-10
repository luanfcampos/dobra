import assert from 'node:assert/strict'
import test from 'node:test'
import { jwtVerify, SignJWT } from 'jose'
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

test('rejects malformed credentials, invalid hashes and forged token claims', async t => {
  const { owner, app, issue, key } = await fixture(t)
  const client = await createClient(owner, 'Demo', ['accounts:write'])
  assert.equal((await issue({ client_id: 'invalid', client_secret: 'x' })).statusCode, 400)
  assert.equal((await issue({ ...client, client_secret: '' })).statusCode, 400)
  await owner.updateTable('clients').set({ secret_hash: Buffer.alloc(1) }).where('id', '=', client.client_id).execute()
  const corrupted = await issue(client)
  assert.equal(corrupted.statusCode, 401)
  assert.equal(corrupted.headers['cache-control'], 'no-store')
  for (const [issuer, audience, scopes] of [
    ['wrong', 'dobra-api', ['accounts:write']],
    ['dobra', 'wrong', ['accounts:write']],
    ['dobra', 'dobra-api', ['accounts:write', 'unknown']],
  ] as const) {
    const token = await new SignJWT({ scopes }).setProtectedHeader({ alg: 'HS256' })
      .setSubject(client.client_id).setIssuer(issuer).setAudience(audience)
      .setIssuedAt().setExpirationTime('15m').sign(key)
    const result = await app.inject({ method: 'POST', url: '/v1/accounts', headers: { authorization: 'Bearer ' + token } })
    assert.equal(result.statusCode, 401)
    assert.match(String(result.headers['www-authenticate']), /^Bearer/)
  }
})

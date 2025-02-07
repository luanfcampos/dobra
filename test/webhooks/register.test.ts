import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { fixture } from '../fixture.ts'
import { decryptSecret } from '../../src/modules/webhooks/secrets.ts'

test('requires scope and stores only authenticated ciphertext', async t => {
  const { app, login, db, webhookKey } = await fixture(t)
  const headers = await login('webhooks:write')
  const url = '/v1/webhook-endpoints'
  const payload = { url: 'https://hooks.example.invalid/events' }
  const request = { method: 'POST', url, headers, payload } as const
  assert.equal((await app.inject({ ...request, headers: await login('admin') })).statusCode, 403)
  assert.equal((await app.inject({ ...request, payload: { url: 'https://127.0.0.1' } })).statusCode, 400)
  const result = await app.inject(request)
  assert.equal(result.statusCode, 201)
  assert.equal(result.headers['cache-control'], 'no-store')
  const { id, secret } = result.json()
  assert.match(secret, /^whsec_/)
  const [row] = (await sql<{ secret_encrypted: Buffer }>`SELECT secret_encrypted FROM webhook_endpoints`.execute(db)).rows
  assert.ok(row)
  const encrypted = row.secret_encrypted
  assert.ok(!encrypted.includes(secret))
  assert.equal(decryptSecret(id, webhookKey, encrypted), secret)
  assert.throws(() => decryptSecret('other', webhookKey, encrypted))
  encrypted[12] = encrypted[12]! ^ 1
  assert.throws(() => decryptSecret(id, webhookKey, encrypted))
})

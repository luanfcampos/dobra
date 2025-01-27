import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'

test('freezes eligible endpoints and finishes events without recipients', async t => {
  const { account, pay, db, owner } = await payments(t)
  const a = await account(100)
  const b = await account()
  async function endpoint(id: string, active = true) {
    const result = await sql<{id: string}>`
      INSERT INTO webhook_endpoints(client_id, url, secret_encrypted, active)
      SELECT client_id, 'https://demo.invalid', 'fixture', ${active} FROM accounts WHERE id=${id}
      RETURNING id
    `.execute(owner)
    return result.rows[0]!.id
  }
  const expected = [await endpoint(a.id), await endpoint(b.id), await endpoint(b.id)]
  await endpoint(a.id, false)
  await endpoint((await account()).id)
  assert.equal((await pay(a, b, 10)).statusCode, 201)
  await endpoint(b.id)
  const batches = await Promise.all([routeBatch(db), routeBatch(db)])
  assert.equal(batches[0] + batches[1], 2)
  assert.equal(await routeBatch(db), 0)
  const targets = await sql<{endpoint_id: string}>`SELECT endpoint_id FROM webhook_deliveries`.execute(db)
  assert.deepEqual(targets.rows.map(row => row.endpoint_id).sort(), expected.sort())
  const done = await sql`SELECT type FROM outbox_events WHERE published_at IS NOT NULL`.execute(db)
  assert.deepEqual(done.rows, [{ type: 'deposit.created' }])
})

test('two relays reserve disjoint batches and route once for a shared client', async t => {
  const { account, app, db, owner, pay } = await payments(t)
  const a = await account(500)
  await routeBatch(db)
  const created = await app.inject({ method: 'POST', url: '/v1/accounts', headers: a.headers })
  const id = created.json().id
  const key = await app.inject({ method: 'POST', url: '/v1/accounts/' + id + '/keys',
    headers: a.headers, payload: { type: 'RANDOM' } })
  const b = { id, key: key.json().key, headers: a.headers }
  await sql`INSERT INTO webhook_endpoints(client_id,url,secret_encrypted)
    SELECT client_id,'https://demo.invalid','fixture' FROM accounts WHERE id=${id}`.execute(owner)
  const results = await Promise.all(Array.from({ length: 101 }, () => pay(a, b, 1)))
  assert.ok(results.every(r => r.statusCode === 201))
  const counts = await Promise.all([routeBatch(db), routeBatch(db)])
  assert.deepEqual(counts.sort((x, y) => x - y), [1, 100])
  assert.equal((await sql`SELECT * FROM webhook_deliveries`.execute(db)).rows.length, 101)
})

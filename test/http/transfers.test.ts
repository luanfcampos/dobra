import { dailySpending } from '../../src/modules/transfers/create-transfer.ts'
import { sql } from 'kysely'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { payments } from '../payments.ts'

test('transfers by normalized key and protects the payer', async t => {
  const { account, pay, balance, owner, app: api } = await payments(t)
  const a = await account(500)
  const b = await account()
  const result = await pay(a, { ...b, key: b.key.toUpperCase() }, 200)
  assert.equal(result.statusCode, 201)
  const read = (headers: typeof a.headers) => api.inject({ url: String(result.headers.location), headers })
  for (const party of [a,b]) assert.deepEqual((await read(party.headers)).json(), result.json())
  assert.equal((await read((await account()).headers)).statusCode, 404)
  assert.equal(result.json().type, 'TRANSFER')
  assert.equal(await balance(a), 300)
  assert.equal(await balance(b), 200)
  const unknown = { ...b, key: randomUUID() }
  assert.equal((await pay({ ...a, headers: b.headers }, unknown, 1)).statusCode, 404)
  assert.equal((await pay(a, unknown, 1)).json().type, 'urn:dobra:problem:key-not-found')
  assert.equal((await pay(a, a, 1)).json().type, 'urn:dobra:problem:same-account')
  assert.equal((await pay(a, b, 301)).json().type, 'urn:dobra:problem:insufficient-funds')
  await owner.updateTable('accounts').set({ status: 'BLOCKED' }).where('id', '=', b.id).execute()
  assert.equal((await pay(a, b, 1)).json().type, 'urn:dobra:problem:account-blocked')
})

test('counts only outgoing transfers on the local calendar date', async t => {
  const { account, pay, owner, db } = await payments(t)
  const a = await account(500)
  const b = await account()
  await owner.updateTable('accounts').set({ daily_limit_cents: 100 }).where('id', '=', a.id).execute()
  const first = await pay(a, b, 100)
  assert.equal(first.statusCode, 201)
  assert.equal((await pay(a, b, 1)).json().type, 'urn:dobra:problem:daily-limit-exceeded')
  await sql`UPDATE transfers SET created_at = '2025-01-20T02:59:59Z' WHERE id = ${first.json().id}`.execute(owner)
  assert.equal(await dailySpending(db, a.id, new Date('2025-01-20T02:59:59Z')), 100)
  assert.equal(await dailySpending(db, b.id, new Date('2025-01-20T02:59:59Z')), 0)
  assert.equal(await dailySpending(db, a.id, new Date('2025-01-20T03:00:00Z')), 0)
})

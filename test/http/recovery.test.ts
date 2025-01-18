import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'

test('releases reservations after a lock timeout or a late write failure', async t => {
  const { account, pay, balance, owner, db } = await payments(t)
  const a = await account(5000)
  const b = await account()
  await owner.transaction().execute(async tx => {
    await sql`SELECT id FROM accounts WHERE id = ${a.id} FOR UPDATE`.execute(tx)
    const started = performance.now()
    const conflict = await pay(a, b, 1000, 'locked')
    assert.equal(conflict.statusCode, 409)
    assert.ok(performance.now() - started >= 2000)
  })
  assert.equal((await pay(a, b, 1000, 'locked')).statusCode, 201)
  await sql`ALTER TABLE outbox_events ADD CONSTRAINT reject_transfer CHECK (type <> 'transfer.created') NOT VALID`.execute(owner)
  assert.equal((await pay(a, b, 500, 'failed')).statusCode, 500)
  assert.equal(await balance(a), 4000)
  assert.equal(await balance(b), 1000)
  assert.equal((await sql`SELECT * FROM idempotency_keys WHERE key = 'failed'`.execute(db)).rows.length, 0)
  assert.equal((await sql`SELECT * FROM transfers WHERE type = 'TRANSFER'`.execute(db)).rows.length, 1)
  assert.equal((await sql`SELECT * FROM ledger_entries`.execute(db)).rows.length, 4)
  await sql`ALTER TABLE outbox_events DROP CONSTRAINT reject_transfer`.execute(owner)
  assert.equal((await pay(a, b, 500, 'failed')).statusCode, 201)
  assert.equal(await balance(b), 1500)
})

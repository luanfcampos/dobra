import { pruneKeys } from '../../src/modules/transfers/retention.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { fixture } from '../fixture.ts'
import { createClient } from '../../src/modules/auth/clients.ts'
import { createDeposit } from '../../src/modules/transfers/create-transfer.ts'

test('posts a balanced deposit with one event and one receipt', async t => {
  const { db, owner } = await fixture(t)
  const { client_id } = await createClient(owner, 'Demo', ['admin'])
  const account = await db.insertInto('accounts').values({ client_id }).returning('id').executeTakeFirstOrThrow()
  const input = { accountId: account.id, amountCents: 2590 }
  const receipt = await createDeposit(db, client_id, 'demo', input)
  assert.deepEqual(await createDeposit(db, client_id, 'demo', input), receipt)
  const { rows } = await sql`
    SELECT direction, amount_cents, balance_after_cents, balance_cents FROM ledger_entries
    JOIN accounts ON accounts.id = account_id WHERE transfer_id = ${receipt.id} ORDER BY direction
  `.execute(db)
  assert.deepEqual(rows, [
    { direction: 'C', amount_cents: 2590, balance_after_cents: 2590, balance_cents: 2590 },
    { direction: 'D', amount_cents: 2590, balance_after_cents: -2590, balance_cents: -2590 },
  ])
  assert.deepEqual((await sql`SELECT type, payload->>'transferId' AS id FROM outbox_events`.execute(db)).rows,
    [{ type: 'deposit.created', id: receipt.id }])
  await createDeposit(db, client_id, 'recent', input)
  await createDeposit(db, client_id, 'old', input)
  await sql`UPDATE idempotency_keys SET created_at = now() - interval '169 hours'
    WHERE key IN ('demo','old')`.execute(owner)
  assert.equal(await pruneKeys(db, 1), 1)
  assert.equal(await pruneKeys(db), 1)
  assert.equal(await pruneKeys(db), 0)
  assert.deepEqual((await sql`SELECT key FROM idempotency_keys`.execute(db)).rows, [{ key: 'recent' }])
})

import { sql } from 'kysely'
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

test('rolls back a late failure, releases the key and reconciles all balances', async t => {
  const { app, login, owner, db } = await fixture(t)
  const customer = await login('accounts:write', 'accounts:read')
  const admin = await login('admin')
  const account = await app.inject({ method: 'POST', url: '/v1/accounts', headers: customer })
  const accountId = account.json().id
  const deposit = (key: string, amountCents: number) => app.inject({
    method: 'POST', url: '/v1/deposits',
    headers: { ...admin, 'idempotency-key': key }, payload: { accountId, amountCents },
  })
  await sql`ALTER TABLE outbox_events ADD CONSTRAINT reject_event CHECK (false)`.execute(owner)
  const failed = await deposit('retry', 250)
  assert.equal(failed.statusCode, 500)
  assert.doesNotMatch(failed.body, /reject_event|outbox|INSERT|stack/)
  for (const table of ['transfers', 'ledger_entries', 'idempotency_keys', 'outbox_events']) {
    assert.equal((await sql`SELECT * FROM ${sql.table(table)}`.execute(db)).rows.length, 0)
  }
  assert.equal((await sql`SELECT * FROM accounts WHERE balance_cents <> 0`.execute(db)).rows.length, 0)
  await sql`ALTER TABLE outbox_events DROP CONSTRAINT reject_event`.execute(owner)
  const first = await deposit('retry', 250)
  assert.equal(first.statusCode, 201)
  assert.equal((await deposit('retry', 250)).body, first.body)
  assert.equal((await deposit('second', 750)).statusCode, 201)
  const read = await app.inject({ url: '/v1/accounts/' + accountId, headers: customer })
  assert.equal(read.json().balanceCents, 1000)

  const mismatches = await sql`
    SELECT a.id FROM accounts a LEFT JOIN ledger_entries e ON e.account_id = a.id
    GROUP BY a.id HAVING a.balance_cents <> COALESCE(SUM(
      CASE e.direction WHEN 'C' THEN e.amount_cents ELSE -e.amount_cents END
    ), 0)::bigint
  `.execute(db)
  assert.deepEqual(mismatches.rows, [])
  assert.deepEqual((await sql`SELECT SUM(balance_cents)::bigint AS total FROM accounts`.execute(db)).rows,
    [{ total: 0 }])
  const pairs = await sql`
    SELECT t.id FROM transfers t
    JOIN ledger_entries d ON d.transfer_id = t.id AND d.direction = 'D'
    JOIN ledger_entries c ON c.transfer_id = t.id AND c.direction = 'C'
    WHERE d.account_id = t.debit_account_id AND c.account_id = t.credit_account_id
      AND d.amount_cents = t.amount_cents AND c.amount_cents = t.amount_cents
  `.execute(db)
  assert.equal(pairs.rows.length, 2)
  assert.equal((await sql`SELECT * FROM ledger_entries`.execute(db)).rows.length, 4)
  assert.equal((await sql`SELECT * FROM outbox_events`.execute(db)).rows.length, 2)
  for (const command of [sql`UPDATE ledger_entries SET amount_cents = 1`, sql`DELETE FROM ledger_entries`]) {
    await assert.rejects(command.execute(db), { code: '42501' })
  }
})

test('rejects fractional JSON tokens that round to safe integers', async t => {
  const { app, login } = await fixture(t)
  const customer = await login('accounts:write')
  const admin = await login('admin')
  const account = await app.inject({ method: 'POST', url: '/v1/accounts', headers: customer })
  const headers = { ...admin, 'content-type': 'application/json', 'idempotency-key': 'precision' }
  const send = (amount: string) => app.inject({ method: 'POST', url: '/v1/deposits', headers,
    payload: '{"accountId":"' + account.json().id + '","amountCents":' + amount + '}' })
  for (const amount of ['1.0000000000000001', '9007199254740990.5', '10000000000000000001e-19', '1e-400']) {
    assert.equal((await send(amount)).statusCode, 400)
  }
  assert.equal((await send('1.00e2')).statusCode, 201)
  assert.equal((await send('100')).json().amountCents, 100)
})

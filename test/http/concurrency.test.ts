import { sql } from 'kysely'
import assert from 'node:assert/strict'
import test from 'node:test'
import { payments } from '../payments.ts'

test('serializes competing debits before checking available funds and limits', async t => {
  const { account, owner, balance, pay } = await payments(t)
  for (const [count, initial, limit, expected, reason] of [
    [100, 50000, 100000, 50, 'insufficient-funds'],
    [20, 50000, 5000, 5, 'daily-limit-exceeded'],
  ] as const) {
    const a = await account(initial)
    const b = await account()
    await owner.updateTable('accounts').set({ daily_limit_cents: limit }).where('id', '=', a.id).execute()
    const results = await Promise.all(Array.from({ length: count }, () => pay(a, b, 1000)))
    const accepted = results.filter(r => r.statusCode === 201)
    const rejected = results.filter(r => r.statusCode === 422 && r.json().type === 'urn:dobra:problem:' + reason)
    assert.equal(accepted.length, expected)
    assert.equal(rejected.length, count - expected)
    assert.equal(await balance(a), initial - expected * 1000)
    assert.equal(await balance(b), expected * 1000)
    t.diagnostic(`${reason}: ${accepted.length} accepted, ${rejected.length} rejected`)
  }
})

test('commits one transfer for twenty simultaneous identical requests', async t => {
  const { account, pay, db, balance } = await payments(t)
  const a = await account(10000)
  const b = await account()
  const responses = await Promise.all(Array.from({ length: 20 }, () => pay(a, b, 1000, 'shared')))
  for (const response of responses) {
    assert.equal(response.statusCode, 201)
    assert.equal(response.body, responses[0]?.body)
    assert.equal(response.headers.location, responses[0]?.headers.location)
  }
  const conflict = await pay(a, b, 1001, 'shared')
  assert.equal(conflict.statusCode, 422)
  assert.equal(conflict.json().type, 'urn:dobra:problem:idempotency-key-reused')
  assert.equal(await balance(a), 9000)
  assert.equal(await balance(b), 1000)
  const counts = await sql`
    SELECT (SELECT count(*) FROM transfers WHERE type = 'TRANSFER') AS movements,
      (SELECT count(*) FROM ledger_entries l JOIN transfers t ON t.id=l.transfer_id
        WHERE t.type = 'TRANSFER') AS entries,
      (SELECT count(*) FROM outbox_events WHERE type = 'transfer.created') AS events
  `.execute(db)
  assert.deepEqual(counts.rows, [{ movements: 1, entries: 2, events: 1 }])
})

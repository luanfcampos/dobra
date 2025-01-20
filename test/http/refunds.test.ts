import { sql } from 'kysely'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { payments } from '../payments.ts'

function refunds(app: FastifyInstance, headers: { authorization: string }, id: string) {
  return (amountCents?: number, key: string = randomUUID()) => app.inject({
    method: 'POST', url: '/v1/transfers/' + id + '/refunds',
    headers: { ...headers, 'idempotency-key': key },
    payload: amountCents === undefined ? {} : { amountCents },
  })
}

test('refunds partial amounts then replays the final remainder', async t => {
  const { account, balance, pay, app } = await payments(t)
  const a = await account(10000)
  const b = await account()
  const original = (await pay(a, b, 8000)).json()
  const refund = refunds(app, b.headers, original.id)
  assert.equal((await refunds(app, a.headers, original.id)()).statusCode, 404)
  assert.equal((await refund(0)).statusCode, 400)
  const partial = await refund(2000)
  assert.equal(partial.statusCode, 201)
  assert.equal(partial.json().type, 'REFUND')
  assert.equal((await refund(7000)).json().type, 'urn:dobra:problem:refund-exceeds-remaining')
  const remaining = await refund(undefined, 'remainder')
  assert.equal(remaining.json().amountCents, 6000)
  const replay = await refund(undefined, 'remainder')
  assert.equal(replay.statusCode, 201)
  assert.equal(replay.body, remaining.body)
  assert.equal(replay.headers.location, remaining.headers.location)
  assert.equal((await refund()).json().type, 'urn:dobra:problem:already-refunded')
  assert.equal(await balance(a), 10000)
  assert.equal(await balance(b), 0)
})

test('rejects invalid origins and checks funds without reopening daily limits', async t => {
  const { account, owner, db, pay, app } = await payments(t)
  const a = await account(2000)
  const b = await account()
  const c = await account()
  const [deposit] = (await sql<{id: string}>`SELECT id FROM transfers WHERE type='DEPOSIT'`.execute(db)).rows
  assert.ok(deposit)
  const invalid = 'urn:dobra:problem:not-refundable'
  assert.equal((await refunds(app, a.headers, deposit.id)()).json().type, invalid)
  await owner.updateTable('accounts').set({ daily_limit_cents: 1000 }).execute()
  const original = await pay(a, b, 1000)
  const refund = refunds(app, b.headers, original.json().id)
  assert.equal((await pay(b, c, 600)).statusCode, 201)
  assert.equal((await refund()).json().type, 'urn:dobra:problem:insufficient-funds')
  const partial = await refund(400)
  assert.equal(partial.statusCode, 201)
  assert.equal((await refunds(app, a.headers, partial.json().id)()).json().type, invalid)
  assert.equal((await pay(a, b, 1)).json().type, 'urn:dobra:problem:daily-limit-exceeded')
  assert.equal((await pay(c, b, 400)).statusCode, 201)
  assert.equal((await pay(b, c, 400)).statusCode, 201)
})

test('accepts exactly three concurrent refunds of 3000 against 10000', async t => {
  const { account, pay, balance, app, db } = await payments(t)
  const a = await account(10000)
  const b = await account()
  const original = await pay(a, b, 10000)
  const refund = refunds(app, b.headers, original.json().id)
  const responses = await Promise.all(Array.from({ length: 10 }, () => refund(3000)))
  assert.equal(responses.filter(r => r.statusCode === 201).length, 3)
  assert.equal(responses.filter(r => r.statusCode === 422 &&
    r.json().type === 'urn:dobra:problem:refund-exceeds-remaining').length, 7)
  assert.equal(await balance(a), 9000)
  assert.equal(await balance(b), 1000)
  assert.equal((await refund()).json().amountCents, 1000)
  assert.equal(await balance(a), 10000)
  assert.equal(await balance(b), 0)
  const events = await sql`SELECT id FROM outbox_events WHERE type='refund.created'`.execute(db)
  assert.equal(events.rows.length, 4)
})

test('enforces the ninety-day deadline and leaves the original unchanged', async t => {
  const { account, pay, app, owner, balance } = await payments(t)
  const a = await account(10000)
  const b = await account()
  const id = (await pay(a, b, 10000)).json().id
  const refund = refunds(app, b.headers, id)
  await sql`UPDATE transfers SET created_at = now() - interval '90 days' + interval '1 minute'
    WHERE id = ${id}`.execute(owner)
  const read = () => sql`SELECT * FROM transfers WHERE id = ${id}`.execute(owner)
  const before = await read()
  assert.equal((await refund(1000, 'partial')).statusCode, 201)
  assert.deepEqual((await read()).rows, before.rows)
  await sql`UPDATE transfers SET created_at = now() - interval '90 days' - interval '1 minute'
    WHERE id = ${id}`.execute(owner)
  const expired = await refund()
  assert.equal(expired.statusCode, 422)
  assert.equal(expired.json().type, 'urn:dobra:problem:refund-expired')
  assert.equal((await refund(1000, 'partial')).statusCode, 201)
  assert.equal(await balance(b), 9000)
})

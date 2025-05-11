import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { sql } from 'kysely'
import { payments } from '../payments.ts'

test('returns statement rows only to their owner and validates page bounds', async t => {
  const { app, account } = await payments(t)
  const a = await account(100)
  const b = await account()
  const url = '/v1/accounts/' + a.id + '/statement'
  const read = (query: string) => app.inject({ url: url + '?' + query, headers: a.headers })
  assert.equal((await app.inject({ url, headers: b.headers })).statusCode, 404)
  const page = (await read('limit=100')).json()
  assert.equal(page.nextCursor, null)
  assert.equal(page.items[0].balanceAfterCents, 100)
  for (const query of ['limit=0', 'limit=101', 'cursor=abc', 'cursor=9007199254740992', 'limit=2.5']) {
    assert.equal((await read(query)).statusCode, 400)
  }
})

test('describes entries and computes refundable amounts across refunds and expiry', async t => {
  const { app, account, owner } = await payments(t)
  const a = await account(10000)
  const b = await account()
  const send = (headers: Record<string, string>, payload: object) => app.inject({
    method: 'POST', url: '/v1/transfers',
    headers: { ...headers, 'idempotency-key': randomUUID() }, payload,
  })
  const refund = (party: typeof a, id: string, payload: object) => app.inject({
    method: 'POST', url: '/v1/transfers/' + id + '/refunds',
    headers: { ...party.headers, 'idempotency-key': randomUUID() }, payload,
  })
  const statement = async (party: typeof a) => {
    const response = await app.inject({ url: '/v1/accounts/' + party.id + '/statement?limit=100', headers: party.headers })
    assert.equal(response.statusCode, 200)
    return { text: response.body, items: response.json().items as Record<string, unknown>[] }
  }
  const keys = ['amountCents', 'balanceAfterCents', 'createdAt', 'description', 'direction',
    'id', 'originalId', 'refundableCents', 'transferId', 'type']

  const original = await send(a.headers, {
    fromAccountId: a.id, toKey: b.key, amountCents: 8000, description: 'Aluguel de maio',
  })
  assert.equal(original.statusCode, 201)
  const originalId = original.json().id as string

  const received = await statement(b)
  for (const item of received.items) assert.deepEqual(Object.keys(item).sort(), keys)
  const entry = (items: Record<string, unknown>[], transferId: string) =>
    items.find(item => item.transferId === transferId)!
  const incoming = entry(received.items, originalId)
  assert.equal(incoming.direction, 'C')
  assert.equal(incoming.type, 'TRANSFER')
  assert.equal(incoming.description, 'Aluguel de maio')
  assert.equal(incoming.originalId, null)
  assert.equal(incoming.refundableCents, 8000)
  for (const value of [a.id, a.key, 'Demo']) assert.equal(received.text.includes(value), false)

  const sent = await statement(a)
  for (const item of sent.items) assert.deepEqual(Object.keys(item).sort(), keys)
  const outgoing = entry(sent.items, originalId)
  assert.equal(outgoing.direction, 'D')
  assert.equal(outgoing.type, 'TRANSFER')
  assert.equal(outgoing.description, 'Aluguel de maio')
  assert.equal(outgoing.originalId, null)
  assert.equal(outgoing.refundableCents, null)
  const deposit = sent.items.find(item => item.type === 'DEPOSIT')!
  assert.equal(deposit.description, null)
  assert.equal(deposit.originalId, null)
  assert.equal(deposit.refundableCents, null)
  for (const value of [b.id, b.key, 'Demo']) assert.equal(sent.text.includes(value), false)

  const partial = await refund(b, originalId, { amountCents: 3000 })
  assert.equal(partial.statusCode, 201)
  const afterPartial = await statement(b)
  const partialRefund = entry(afterPartial.items, partial.json().id)
  assert.equal(partialRefund.type, 'REFUND')
  assert.equal(partialRefund.direction, 'D')
  assert.equal(partialRefund.description, null)
  assert.equal(partialRefund.originalId, originalId)
  assert.equal(partialRefund.refundableCents, null)
  assert.equal(entry(afterPartial.items, originalId).refundableCents, 5000)
  const payerAfterPartial = await statement(a)
  const receivedRefund = entry(payerAfterPartial.items, partial.json().id)
  assert.equal(receivedRefund.type, 'REFUND')
  assert.equal(receivedRefund.direction, 'C')
  assert.equal(receivedRefund.originalId, originalId)
  assert.equal(receivedRefund.refundableCents, null)
  assert.equal(entry(payerAfterPartial.items, originalId).refundableCents, null)

  const total = await refund(b, originalId, {})
  assert.equal(total.statusCode, 201)
  assert.equal(entry((await statement(b)).items, originalId).refundableCents, 0)

  const second = (await send(a.headers, { fromAccountId: a.id, toKey: b.key, amountCents: 500 })).json()
  const secondRead = await statement(b)
  assert.equal(entry(secondRead.items, second.id).description, null)
  assert.equal(entry(secondRead.items, second.id).refundableCents, 500)
  assert.equal((await refund(b, second.id, { amountCents: 200 })).statusCode, 201)
  assert.equal(entry((await statement(b)).items, second.id).refundableCents, 300)

  const boundary = (await send(a.headers, { fromAccountId: a.id, toKey: b.key, amountCents: 400 })).json()
  await sql`UPDATE transfers SET created_at = now() - interval '2159 hours' WHERE id = ${boundary.id}`.execute(owner)
  assert.equal(entry((await statement(b)).items, boundary.id).refundableCents, 400)
  await sql`UPDATE transfers SET created_at = now() - interval '2160 hours' - interval '1 minute' WHERE id = ${boundary.id}`.execute(owner)
  assert.equal(entry((await statement(b)).items, boundary.id).refundableCents, 0)
  await sql`UPDATE transfers SET created_at = now() - interval '2160 hours' - interval '1 minute' WHERE id = ${second.id}`.execute(owner)
  assert.equal(entry((await statement(b)).items, second.id).refundableCents, 0)
})

test('does not skip or repeat entries when a credit arrives between pages', async t => {
  const { app, pay, account } = await payments(t)
  const a = await account(100)
  const b = await account()
  const page = async (suffix: string) => (await app.inject({
    url: '/v1/accounts/' + b.id + '/statement?limit=1' + suffix, headers: b.headers,
  })).json()
  const oldest = await pay(a, b, 10)
  const next = await pay(a, b, 20)
  const first = await page('')
  assert.equal(first.items[0].transferId, next.json().id)
  const [incoming, second] = await Promise.all([
    pay(a, b, 30), page('&cursor=' + first.nextCursor),
  ])
  assert.equal(second.items[0].transferId, oldest.json().id)
  assert.equal(second.nextCursor, null)
  assert.deepEqual(await page('&cursor=' + first.nextCursor), second)
  assert.equal((await page('')).items[0].transferId, incoming.json().id)
})

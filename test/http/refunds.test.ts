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

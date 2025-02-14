import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { setup, resolve } from './setup.ts'
import { rabbit } from '../rabbit.ts'
import { publisher } from '../../src/infra/publish.ts'
import { deadLetters, deliveries } from '../../src/infra/rabbit.ts'
import { deliver } from '../../src/modules/webhooks/deliver.ts'
import { dispatchNext } from '../../src/modules/webhooks/dispatch.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'

test('persists five HTTP 500 attempts and retries a lost DLQ publish', async t => {
  const { db, webhookKey, task } = await setup(t)
  const { channel } = await rabbit(t)
  const send = publisher(channel)
  await publishNext(db, send)
  let time = Date.now()
  const now = () => new Date(time)
  const stamps: number[] = []
  const run = () => deliver(db, webhookKey, task, {
    resolve, now, transport: async () => { stamps.push(time); return 500 },
  })
  for (const delay of [10000, 60000, 300000, 1800000, 0]) {
    const msg = await channel.get(deliveries, { noAck: false })
    assert.ok(msg)
    assert.deepEqual(JSON.parse(msg.content.toString()), task)
    await run()
    channel.ack(msg)
    await run()
    if (!delay) break
    time += delay - 1
    assert.equal(await dispatchNext(db, send, now()), false)
    time++
    assert.equal(await dispatchNext(db, send, now()), true)
  }
  const gaps = stamps.slice(1).map((at, i) => (at - stamps[i]!) / 1000)
  assert.deepEqual(gaps, [10, 60, 300, 1800])
  t.diagnostic('Retry intervals in seconds: ' + gaps.join(', '))
  await assert.rejects(dispatchNext(db, async () => { throw new Error('offline') }, now()))
  assert.equal(await dispatchNext(db, send, now()), true)
  assert.equal(await dispatchNext(db, send, now()), false)
  const state = await sql`SELECT status, attempts, last_status_code, dispatch_pending FROM webhook_deliveries`.execute(db)
  assert.deepEqual(state.rows, [{ status: 'DEAD', attempts: 5, last_status_code: 500, dispatch_pending: false }])
  assert.equal((await channel.checkQueue(deliveries)).messageCount, 0)
  assert.equal((await channel.checkQueue(deadLetters)).messageCount, 1)
  const dead = await channel.get(deadLetters, { noAck: false })
  assert.ok(dead)
  assert.deepEqual(JSON.parse(dead.content.toString()), task)
  channel.ack(dead)
})

test('moves disabled endpoints to the DLQ without an HTTP attempt', async t => {
  const { db, owner, webhookKey, task } = await setup(t)
  const { channel } = await rabbit(t)
  const send = publisher(channel)
  await publishNext(db, send)
  await sql`UPDATE webhook_endpoints SET active=false WHERE id=${task.endpointId}`.execute(owner)
  let calls = 0
  await deliver(db, webhookKey, task, { resolve, transport: async () => { calls++; return 204 } })
  assert.equal(calls, 0)
  assert.equal(await dispatchNext(db, send), true)
  assert.equal(await dispatchNext(db, send), false)
  assert.deepEqual((await sql`SELECT status, attempts, dispatch_pending FROM webhook_deliveries`.execute(db)).rows,
    [{ status: 'DEAD', attempts: 0, dispatch_pending: false }])
  const dead = await channel.get(deadLetters, { noAck: false })
  assert.ok(dead)
  assert.deepEqual(JSON.parse(dead.content.toString()), task)
  channel.ack(dead)
})

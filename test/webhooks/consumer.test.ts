import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'kysely'
import { rabbit } from '../rabbit.ts'
import { setup, resolve } from './setup.ts'
import { consume } from '../../src/modules/webhooks/consumer.ts'
import { dispatchNext } from '../../src/modules/webhooks/dispatch.ts'
import { publisher } from '../../src/infra/publish.ts'
import { deliveries } from '../../src/infra/rabbit.ts'

test('recovers an expired claim and acknowledges duplicates after one delivery', async t => {
  const { db, webhookKey, task } = await setup(t)
  const { channel, connection } = await rabbit(t)
  const send = publisher(channel)
  await sql`UPDATE webhook_deliveries SET attempts=1, lease_until=now() + interval '30 seconds'`.execute(db)
  const time = Date.now()
  assert.equal(await dispatchNext(db, send, new Date(time)), false)
  const now = () => new Date(time + 31000)
  assert.equal(await dispatchNext(db, send, now()), true)
  await send(deliveries, task)
  const stop = new AbortController()
  let calls = 0
  const worker = await connection.createChannel()
  const running = consume(worker, db, webhookKey, stop.signal, {
    resolve, now, transport: async () => { calls++; await sleep(50); return 200 },
  })
  try {
    for (let i = 0; i < 100; i++) {
      const done = await sql`SELECT * FROM webhook_deliveries WHERE status='DELIVERED' AND attempts=2`.execute(db)
      if (done.rows.length === 1) break
      await sleep(50)
    }
    assert.equal(calls, 1)
    assert.deepEqual((await sql`SELECT status FROM webhook_deliveries`.execute(db)).rows, [{ status: 'DELIVERED' }])
  } finally {
    stop.abort()
    await running
    await worker.close()
  }
  assert.equal((await channel.checkQueue(deliveries)).messageCount, 0)
})

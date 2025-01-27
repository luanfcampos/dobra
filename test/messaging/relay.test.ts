import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { rabbit } from '../rabbit.ts'
import { payments } from '../payments.ts'
import { publisher } from '../../src/infra/publish.ts'
import { deliveries } from '../../src/infra/rabbit.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'

test('recovers a partial publish with two competing relays', async t => {
  const { account, owner, db, pay } = await payments(t)
  const { channel } = await rabbit(t)
  const a = await account(100)
  const b = await account()
  await sql`INSERT INTO webhook_endpoints(client_id, url, secret_encrypted)
    SELECT client_id, 'https://demo.invalid', 'fixture' FROM accounts WHERE kind='CUSTOMER'`.execute(owner)
  assert.equal((await pay(a, b, 50)).statusCode, 201)
  await routeBatch(db)
  const send = publisher(channel)
  let calls = 0
  await assert.rejects(publishNext(db, async (queue, task) => {
    if (++calls === 2) throw new Error('Missing confirm')
    await send(queue, task)
  }), /Missing confirm/)
  const pending = () => sql`SELECT id FROM outbox_events WHERE published_at IS NULL`.execute(db)
  assert.equal((await pending()).rows.length, 1)
  assert.equal((await channel.checkQueue(deliveries)).messageCount, 1)
  const won = await Promise.all([publishNext(db, send), publishNext(db, send)])
  assert.equal(won.filter(Boolean).length, 1)
  assert.equal((await pending()).rows.length, 0)
  const targets = new Set<string>()
  for (let i = 0; i < 3; i++) {
    const msg = await channel.get(deliveries, { noAck: false })
    assert.ok(msg)
    targets.add(JSON.parse(msg.content.toString()).endpointId)
    channel.ack(msg)
  }
  assert.equal(targets.size, 2)
})

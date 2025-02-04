import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { rabbit } from '../rabbit.ts'
import { deliveries } from '../../src/infra/rabbit.ts'
import { publisher } from '../../src/infra/publish.ts'

test('requires routing and confirmation before reporting success', async t => {
  const { channel } = await rabbit(t)
  const send = publisher(channel)
  const task = { eventId: randomUUID(), endpointId: randomUUID() }
  await assert.rejects(send('missing-' + randomUUID(), task), /Unroutable/)
  await send(deliveries, task)
  const msg = await channel.get(deliveries, { noAck: false })
  assert.ok(msg)
  assert.equal(msg.properties.deliveryMode, 2)
  assert.deepEqual(JSON.parse(msg.content.toString()), task)
  channel.ack(msg)
  assert.equal(channel.listenerCount('return'), 0)
})

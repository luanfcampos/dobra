import assert from 'node:assert/strict'
import test from 'node:test'
import { rabbit } from '../rabbit.ts'
import { deliveries, deadLetters } from '../../src/infra/rabbit.ts'

test('declares durable quorum queues on RabbitMQ 4.0.5', async t => {
  const { container, channel } = await rabbit(t)
  for (const name of [deliveries, deadLetters]) {
    assert.equal((await channel.checkQueue(name)).messageCount, 0)
  }
  const queues = await container.exec(['rabbitmqctl', 'list_queues', 'name', 'type', 'durable'])
  assert.equal(queues.exitCode, 0)
  for (const name of [deliveries, deadLetters]) {
    assert.ok(queues.output.includes(name + '\tquorum\ttrue'))
  }
})

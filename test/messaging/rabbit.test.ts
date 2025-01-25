import assert from 'node:assert/strict'
import test from 'node:test'
import { rabbit } from '../rabbit.ts'
import { deliveries, deadLetters, supervise } from '../../src/infra/rabbit.ts'

test('declares durable quorum queues on RabbitMQ 4.0.5', async t => {
  const { container, channel, url } = await rabbit(t)
  for (const name of [deliveries, deadLetters]) {
    assert.equal((await channel.checkQueue(name)).messageCount, 0)
  }
  const queues = await container.exec(['rabbitmqctl', 'list_queues', 'name', 'type', 'durable'])
  assert.equal(queues.exitCode, 0)
  for (const name of [deliveries, deadLetters]) {
    assert.ok(queues.output.includes(name + '\tquorum\ttrue'))
  }
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10000)])
  let sessions = 0
  await supervise(url, signal, async broker => {
    if (++sessions === 1) await broker.connection.close()
    else stop.abort()
  })
  assert.equal(sessions, 2)
})

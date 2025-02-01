import { traced, traceFields } from '../../infra/telemetry.ts'
import { logger } from '../../infra/logger.ts'
import type { Channel, ConsumeMessage } from 'amqplib'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import { deliveries } from '../../infra/rabbit.ts'
import { deliver } from './deliver.ts'
import type { DeliveryOptions } from './send.ts'

const task = z.object({ eventId: z.string().uuid(), endpointId: z.string().uuid() }).strict()

export async function consume(channel: Channel, db: Database, key: Buffer,
  signal: AbortSignal, options: DeliveryOptions = {}) {
  const stopped = Promise.withResolvers<void>()
  const active = new Set<Promise<void>>()
  async function handle(msg: ConsumeMessage) {
    const ids = task.parse(JSON.parse(msg.content.toString()))
    await traced('webhook.consume', msg.properties.headers ?? {}, async () => {
      await deliver(db, key, ids, options)
      logger.info(traceFields(), 'Webhook task processed')
    })
    channel.ack(msg)
  }
  await channel.prefetch(8)
  const { consumerTag } = await channel.consume(deliveries, msg => {
    if (!msg) {
      stopped.reject(new Error('Consumer cancelled'))
      return
    }
    const work = handle(msg).catch(stopped.reject).finally(() => active.delete(work))
    active.add(work)
  }, { noAck: false })
  const abort = () => stopped.resolve()
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (!signal.aborted) await stopped.promise
  } finally {
    signal.removeEventListener('abort', abort)
    await channel.cancel(consumerTag).catch(() => {})
    await Promise.allSettled(active)
  }
}

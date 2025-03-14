import { traced, traceFields } from '../../infra/telemetry.ts'
import { logger } from '../../infra/logger.ts'
import type { ConfirmChannel, ConsumeMessage } from 'amqplib'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import { publishPayload } from '../../infra/publish.ts'
import { deadLetters, deliveries } from '../../infra/rabbit.ts'
import { deliver } from './deliver.ts'
import type { DeliveryOptions } from './send.ts'

const task = z.object({ eventId: z.string().uuid(), endpointId: z.string().uuid() }).strict()

export async function consume(channel: ConfirmChannel, db: Database, key: Buffer,
  signal: AbortSignal, options: DeliveryOptions = {}, onReady?: (ready: boolean) => void) {
  const stopped = Promise.withResolvers<void>()
  // Delivery callbacks can run before consume() returns its tag.
  void stopped.promise.catch(() => {})
  const active = new Set<Promise<void>>()
  async function handle(msg: ConsumeMessage) {
    let ids: z.infer<typeof task>
    try {
      ids = task.parse(JSON.parse(msg.content.toString()))
    } catch {
      await publishPayload(channel, deadLetters, { reason: 'invalid-task' })
      channel.ack(msg)
      logger.warn('Invalid webhook task quarantined')
      return
    }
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
  onReady?.(!signal.aborted)
  const abort = () => stopped.resolve()
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (!signal.aborted) await stopped.promise
  } finally {
    onReady?.(false)
    signal.removeEventListener('abort', abort)
    await channel.cancel(consumerTag).catch(() => {})
    await Promise.allSettled(active)
  }
}

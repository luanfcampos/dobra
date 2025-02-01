import { logger } from './logger.ts'
import { setTimeout as sleep } from 'node:timers/promises'
import amqp from 'amqplib'

export const deliveries = 'dobra.webhooks'
export const deadLetters = 'dobra.webhooks.dead'

export async function openBroker(url: string) {
  const connection = await amqp.connect(url, { timeout: 5000 })
  const controller = new AbortController()
  const disconnected = () => controller.abort()
  connection.on('error', disconnected).once('close', disconnected)
  try {
    const channel = await connection.createConfirmChannel()
    channel.on('error', disconnected).once('close', disconnected)
    for (const queue of [deliveries, deadLetters]) {
      await channel.assertQueue(queue, {
        durable: true, arguments: { 'x-queue-type': 'quorum', 'x-delivery-limit': -1 },
      })
    }
    return { connection, channel, disconnected: controller.signal }
  } catch (error) {
    await connection.close().catch(() => {})
    throw error
  }
}

export type Broker = Awaited<ReturnType<typeof openBroker>>

export async function supervise(url: string, shutdown: AbortSignal,
  run: (broker: Broker, signal: AbortSignal) => Promise<void> = async (_, signal) => {
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  }) {
  let delay = 250
  while (!shutdown.aborted) {
    let broker: Broker | undefined
    const started = Date.now()
    try {
      broker = await openBroker(url)
      await run(broker, AbortSignal.any([shutdown, broker.disconnected]))
    } catch {
      if (!shutdown.aborted) logger.error('RabbitMQ session interrupted')
    } finally {
      await broker?.connection.close().catch(() => {})
    }
    if (Date.now() - started > 30000) delay = 250
    await sleep(delay, undefined, { signal: shutdown }).catch(() => {})
    delay = Math.min(delay * 2, 30000)
  }
}

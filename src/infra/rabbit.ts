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

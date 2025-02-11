import { consume } from './modules/webhooks/consumer.ts'
import { publisher } from './infra/publish.ts'
import { relay } from './modules/outbox/relay.ts'
import { supervise } from './infra/rabbit.ts'
import { maintainKeys } from './modules/transfers/retention.ts'
import { connect } from './db.ts'
import { z } from 'zod'
import { createApp } from './app.ts'

const config = z.object({
  DATABASE_URL: z.string().url(),
  RABBITMQ_URL: z.string().url(),
  JWT_SECRET: z.string().regex(/^[0-9a-f]{64}$/),
  WEBHOOK_KEY: z.string().regex(/^[0-9a-f]{64}$/),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).parse(process.env)

const db = connect(config.DATABASE_URL)
const webhookKey = Buffer.from(config.WEBHOOK_KEY, 'hex')
const app = createApp({ db, key: Buffer.from(config.JWT_SECRET, 'hex'), webhookKey })
const shutdown = new AbortController()
const maintenance = maintainKeys(db, shutdown.signal)
const messaging = supervise(config.RABBITMQ_URL, shutdown.signal, (broker, signal) =>
  relay(db, publisher(broker.channel), signal))
const consumer = supervise(config.RABBITMQ_URL, shutdown.signal, (broker, signal) =>
  consume(broker.channel, db, webhookKey, signal))
app.addHook('onClose', async () => {
  shutdown.abort()
  await Promise.all([maintenance, messaging, consumer])
  await db.destroy()
})
await app.listen({ host: config.HOST, port: config.PORT })

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await app.close() })
}

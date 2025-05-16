import { startTelemetry, observeBacklog, observeDeadLetters, recordDeadLetterSize } from './infra/telemetry.ts'
const sdk = startTelemetry()
const { consume } = await import('./modules/webhooks/consumer.ts')
const { publisher } = await import('./infra/publish.ts')
const { relay } = await import('./modules/outbox/relay.ts')
const { supervise, deadLetters } = await import('./infra/rabbit.ts')
const { maintainKeys } = await import('./modules/transfers/retention.ts')
const { maintainLedger } = await import("./modules/transfers/reconcile.ts")
const { connect } = await import('./db.ts')
const { z } = await import('zod')
const { createApp } = await import('./app.ts')
const { resolveWebDir } = await import('./web.ts')
const config = z.object({
  DATABASE_URL: z.string().url(),
  RABBITMQ_URL: z.string().url(),
  JWT_SECRET: z.string().regex(/^[0-9a-f]{64}$/),
  WEBHOOK_KEY: z.string().regex(/^[0-9a-f]{64}$/),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).parse(process.env)

const db = connect(config.DATABASE_URL)
const stopBacklog = observeBacklog(db)
const stopDeadLetters = observeDeadLetters()
const webhookKey = Buffer.from(config.WEBHOOK_KEY, 'hex')
let relayReady = false
let consumerReady = false
const app = createApp({
  db, key: Buffer.from(config.JWT_SECRET, 'hex'), webhookKey,
  ready: () => relayReady && consumerReady,
  webDir: resolveWebDir(import.meta.url),
})
const shutdown = new AbortController()
const maintenance = maintainKeys(db, shutdown.signal)
const reconciliation = maintainLedger(db, shutdown.signal)
const messaging = supervise(config.RABBITMQ_URL, shutdown.signal, async (broker, signal) => {
  relayReady = true
  try {
    await relay(db, publisher(broker.channel), signal, async () => {
      recordDeadLetterSize((await broker.channel.checkQueue(deadLetters)).messageCount)
    })
  } finally {
    relayReady = false
    recordDeadLetterSize(undefined)
  }
})
const consumer = supervise(config.RABBITMQ_URL, shutdown.signal, (broker, signal) =>
  consume(broker.channel, db, webhookKey, signal, {}, ready => { consumerReady = ready }))
app.addHook('onClose', async () => {
  shutdown.abort()
  await Promise.all([maintenance, messaging, consumer, reconciliation])
  stopBacklog()
  stopDeadLetters()
  await sdk.shutdown().catch(() => {})
  await db.destroy()
})
await app.listen({ host: config.HOST, port: config.PORT })

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await app.close() })
}

import { checkDatabase, connect } from './db.ts'
import { z } from 'zod'
import { createApp } from './app.ts'

const config = z.object({
  DATABASE_URL: z.string().url(),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).parse(process.env)

const db = connect(config.DATABASE_URL)
const app = createApp(() => checkDatabase(db))
app.addHook('onClose', async () => db.destroy())
await app.listen({ host: config.HOST, port: config.PORT })

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await app.close() })
}

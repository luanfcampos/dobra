import { z } from 'zod'
import { createApp } from './app.ts'

const config = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).parse(process.env)

const app = createApp()
await app.listen({ host: config.HOST, port: config.PORT })

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => { await app.close() })
}

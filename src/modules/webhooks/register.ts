import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { sql } from 'kysely'
import { z } from 'zod'
import { contract } from '../../contract.ts'
import type { Database } from '../../db.ts'
import type { Authorize } from '../auth/token.ts'
import { destination, type Resolve } from './destination.ts'
import { generateSecret } from './secrets.ts'

const input = z.object({ url: z.string().url() }).strict()

export function registerWebhooks(app: FastifyInstance, db: Database, authorize: Authorize,
  key: Buffer, resolve?: Resolve) {
  app.post('/v1/webhook-endpoints', { schema: contract({
    summary: 'Cadastrar destino HTTPS e obter o segredo uma única vez',
    scope: 'webhooks:write', body: input, status: 201,
    example: { url: 'https://hooks.example.invalid/events' },
    output: z.object({ id: z.string().uuid(), secret: z.string() }),
  }) }, async (request, reply) => {
    const client = await authorize(request, 'webhooks:write')
    const { url } = await destination(input.parse(request.body).url, resolve)
    const id = randomUUID()
    const { secret, encrypted } = generateSecret(id, key)
    await sql`INSERT INTO webhook_endpoints(id, client_id, url, secret_encrypted)
      VALUES (${id}, ${client}, ${url.href}, ${encrypted})`.execute(db)
    return reply.code(201).header('Cache-Control', 'no-store').send({ id, secret })
  })
}

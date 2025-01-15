import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import type { Authorize } from '../auth/token.ts'
import { createDeposit } from './create-transfer.ts'

const input = z.object({
  accountId: z.string().uuid(),
  amountCents: z.number().int().positive().safe(),
}).strict()
const idempotencyKey = z.string().min(1).max(255)

export function registerDeposits(app: FastifyInstance, db: Database, authorize: Authorize) {
  app.post('/v1/deposits', async (request, reply) => {
    const client = await authorize(request, 'admin')
    const keys = request.raw.rawHeaders.filter((name, i) =>
      i % 2 === 0 && name.toLowerCase() === 'idempotency-key')
    const key = idempotencyKey.parse(keys.length === 1 ? request.headers['idempotency-key'] : undefined)
    const { id, type, amountCents, createdAt } = await createDeposit(db, client, key, input.parse(request.body))
    return reply.code(201).header('Location', `/v1/transfers/${id}`)
      .send({ id, type, amountCents, createdAt })
  })
}

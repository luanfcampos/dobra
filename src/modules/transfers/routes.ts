import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import type { Authorize } from '../auth/token.ts'
import { paymentKey } from '../accounts/keys.ts'
import { createDeposit, createTransfer, type Receipt } from './create-transfer.ts'

const input = z.object({
  accountId: z.string().uuid(),
  amountCents: z.number().int().positive().safe(),
}).strict()
const idempotencyKey = z.string().min(1).max(255)

export const transferInput = z.object({
  fromAccountId: z.string().uuid().toLowerCase(),
  toKey: paymentKey,
  amountCents: z.number().int().positive().safe(),
  description: z.string().max(140).optional(),
}).strict()

function requestKey(request: FastifyRequest) {
  const keys = request.raw.rawHeaders.filter((name, i) =>
    i % 2 === 0 && name.toLowerCase() === 'idempotency-key')
  return idempotencyKey.parse(keys.length === 1 ? request.headers['idempotency-key'] : undefined)
}

function sendReceipt(reply: FastifyReply, { id, type, amountCents, createdAt }: Receipt) {
  return reply.code(201).header('Location', `/v1/transfers/${id}`)
    .send({ id, type, amountCents, createdAt })
}

export function registerTransfers(app: FastifyInstance, db: Database, authorize: Authorize) {
  app.post('/v1/deposits', async (request, reply) => {
    const client = await authorize(request, 'admin')
    return sendReceipt(reply, await createDeposit(db, client, requestKey(request), input.parse(request.body)))
  })

  app.post('/v1/transfers', async (request, reply) => {
    const client = await authorize(request, 'transfers:write')
    return sendReceipt(reply, await createTransfer(db, client, requestKey(request), {
      type: 'TRANSFER', ...transferInput.parse(request.body),
    }))
  })
}

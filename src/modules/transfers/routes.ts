import { sql } from 'kysely'
import { Problem } from '../../errors.ts'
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

  app.get('/v1/transfers/:id', async request => {
    const client = await authorize(request, 'transfers:read')
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params)
    const [receipt] = (await sql<Receipt>`
      SELECT t.id, t.type, t.amount_cents AS "amountCents", t.created_at AS "createdAt"
      FROM transfers t WHERE t.id = ${id} AND EXISTS (
        SELECT 1 FROM accounts a WHERE a.client_id = ${client}
          AND a.id IN (t.debit_account_id, t.credit_account_id)
      )
    `.execute(db)).rows
    if (!receipt) throw new Problem(404, 'transfer-not-found', 'Operação não encontrada.')
    return receipt
  })

  app.post('/v1/transfers/:id/refunds', async (request, reply) => {
    const client = await authorize(request, 'transfers:write')
    const { id } = z.object({ id: z.string().uuid().toLowerCase() }).parse(request.params)
    const body = refundInput.parse(request.body)
    return sendReceipt(reply, await createTransfer(db, client, requestKey(request), {
      type: 'REFUND', originalId: id, amountCents: body.amountCents,
    }))
  })
}

const refundInput = z.object({
  amountCents: z.number().int().positive().safe().optional(),
}).strict().default({})

import { contract, pathId, idempotencyKey, receiptOutput } from '../../contract.ts'
import { Problem } from '../../errors.ts'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import type { Authorize } from '../auth/token.ts'
import { paymentKey } from '../accounts/keys.ts'
import { createDeposit, createTransfer, type Receipt } from './create-transfer.ts'

const input = z.object({
  accountId: z.string().uuid(),
  amountCents: z.number().int().safe().positive(),
}).strict()
const exampleId = '698ec0aa-bee2-4a12-a566-1b840b03d0e2'
const movement = { movement: true, output: receiptOutput, status: 201 as const, errors: [404, 409, 422] }

export const transferInput = z.object({
  fromAccountId: z.string().uuid().toLowerCase(),
  toKey: paymentKey,
  amountCents: z.number().int().safe().positive(),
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
  app.post('/v1/deposits', { schema: contract({
    ...movement, summary: 'Depositar centavos fictícios', scope: 'admin', body: input,
    example: { accountId: exampleId, amountCents: 5000 },
  }) }, async (request, reply) => {
    const client = await authorize(request, 'admin')
    return sendReceipt(reply, await createDeposit(db, client, requestKey(request), input.parse(request.body)))
  })

  app.post('/v1/transfers', { schema: contract({
    ...movement, summary: 'Transferir por chave', scope: 'transfers:write', body: transferInput,
    example: { fromAccountId: exampleId, toKey: 'ana@example.invalid', amountCents: 2590, description: 'Almoço' },
  }) }, async (request, reply) => {
    const client = await authorize(request, 'transfers:write')
    return sendReceipt(reply, await createTransfer(db, client, requestKey(request), {
      type: 'TRANSFER', ...transferInput.parse(request.body),
    }))
  })

  app.get('/v1/transfers/:id', { schema: contract({
    summary: 'Consultar recibo', scope: 'transfers:read', params: pathId, output: receiptOutput, errors: [404],
  }) }, async request => {
    const client = await authorize(request, 'transfers:read')
    const { id } = pathId.parse(request.params)
    const receipt = await db.selectFrom('transfers as t')
      .select(['t.id', 't.type', 't.amount_cents as amountCents', 't.created_at as createdAt'])
      .where('t.id', '=', id)
      .where(eb => eb.exists(eb.selectFrom('accounts as a').select('a.id')
        .where('a.client_id', '=', client)
        .where(eb => eb.or([
          eb('a.id', '=', eb.ref('t.debit_account_id')),
          eb('a.id', '=', eb.ref('t.credit_account_id')),
        ]))))
      .executeTakeFirst()
    if (!receipt) throw new Problem(404, 'transfer-not-found', 'Operação não encontrada.')
    return receipt
  })

  app.post('/v1/transfers/:id/refunds', { schema: contract({
    ...movement, summary: 'Devolver valor parcial ou restante', scope: 'transfers:write',
    params: pathId, body: refundInput, example: { amountCents: 500 },
  }) }, async (request, reply) => {
    const client = await authorize(request, 'transfers:write')
    const { id } = pathId.parse(request.params)
    const body = refundInput.parse(request.body)
    return sendReceipt(reply, await createTransfer(db, client, requestKey(request), {
      type: 'REFUND', originalId: id, amountCents: body.amountCents,
    }))
  })
}

const refundInput = z.object({
  amountCents: z.number().int().safe().positive().optional(),
}).strict().default({})

import { contract, pathId } from '../../contract.ts'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'
import type { Authorize } from '../auth/token.ts'
import { ownedAccount } from './accounts.ts'

const email = z.string().trim().toLowerCase().max(77).email().endsWith('@example.invalid')
const phone = z.string().max(32).regex(/^\+000(?:[ ()-]*\d){10}[ ()-]*$/)
  .transform(value => value.replace(/[ ()-]/g, ''))
export const paymentKey = z.union([email, phone, z.string().uuid().toLowerCase()])
const input = z.discriminatedUnion('type', [
  z.object({ type: z.literal('EMAIL'), key: email }).strict(),
  z.object({ type: z.literal('PHONE'), key: phone }).strict(),
  z.object({ type: z.literal('RANDOM') }).strict(),
])
const keysOutput = z.object({
  items: z.array(z.object({
    key: z.string(), type: z.enum(['EMAIL', 'PHONE', 'RANDOM']), createdAt: z.coerce.date(),
  })),
})

export function registerKeys(app: FastifyInstance, db: Database, authorize: Authorize) {
  app.post('/v1/accounts/:id/keys', { schema: contract({
    summary: 'Cadastrar chave fictícia', scope: 'accounts:write', params: pathId, body: input,
    example: { type: 'EMAIL', key: 'ana@example.invalid' }, status: 201, errors: [404, 422],
    output: z.object({ key: z.string(), type: z.enum(['EMAIL', 'PHONE', 'RANDOM']) }),
  }) }, async (request, reply) => {
    const clientId = await authorize(request, 'accounts:write')
    const account = await ownedAccount(db, clientId, request.params)
    const body = input.parse(request.body)
    const key = body.type === 'RANDOM' ? randomUUID() : body.key
    const created = await db.insertInto('pix_keys').values({ key, type: body.type, account_id: account.id })
      .onConflict(oc => oc.column('key').doNothing()).returning(['key', 'type']).executeTakeFirst()
    if (!created) throw new Problem(422, 'key-already-registered', 'Chave já cadastrada.')
    return reply.code(201).send(created)
  })

  app.get('/v1/accounts/:id/keys', { schema: contract({
    summary: 'Listar chaves da conta', scope: 'accounts:read', params: pathId,
    output: keysOutput, errors: [404],
  }) }, async request => {
    const clientId = await authorize(request, 'accounts:read')
    const account = await ownedAccount(db, clientId, request.params)
    const items = await db.selectFrom('pix_keys').select(['key', 'type', 'created_at as createdAt'])
      .where('account_id', '=', account.id).orderBy('created_at').orderBy('key').execute()
    return { items }
  })
}

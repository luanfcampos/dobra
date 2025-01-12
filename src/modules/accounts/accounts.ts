import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'
import type { Authorize } from '../auth/token.ts'

const fields = ['id', 'balance_cents as balanceCents', 'daily_limit_cents as dailyLimitCents', 'status'] as const
const params = z.object({ id: z.string().uuid() })

export async function ownedAccount(db: Database, clientId: string, input: unknown) {
  const { id } = params.parse(input)
  const account = await db.selectFrom('accounts').select(fields)
    .where('id', '=', id).where('client_id', '=', clientId).where('kind', '=', 'CUSTOMER')
    .executeTakeFirst()
  if (!account) throw new Problem(404, 'account-not-found', 'Conta não encontrada.')
  return account
}

export function registerAccounts(app: FastifyInstance, db: Database, authorize: Authorize) {
  app.post('/v1/accounts', async (request, reply) => {
    const clientId = await authorize(request, 'accounts:write')
    z.object({}).strict().optional().parse(request.body)
    const account = await db.insertInto('accounts').values({ client_id: clientId })
      .returning(fields).executeTakeFirstOrThrow()
    return reply.code(201).header('Location', `/v1/accounts/${account.id}`).send(account)
  })

  app.get('/v1/accounts/:id', async request => {
    const clientId = await authorize(request, 'accounts:read')
    return ownedAccount(db, clientId, request.params)
  })
}

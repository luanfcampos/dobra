import { accountOutput, contract, pathId, statementOutput } from '../../contract.ts'
import { sql } from 'kysely'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'
import type { Authorize } from '../auth/token.ts'

const fields = ['id', 'balance_cents as balanceCents', 'daily_limit_cents as dailyLimitCents', 'status'] as const
const newAccount = z.object({}).strict().optional()

export async function ownedAccount(db: Database, clientId: string, input: unknown) {
  const { id } = pathId.parse(input)
  const account = await db.selectFrom('accounts').select(fields)
    .where('id', '=', id).where('client_id', '=', clientId).where('kind', '=', 'CUSTOMER')
    .executeTakeFirst()
  if (!account) throw new Problem(404, 'account-not-found', 'Conta não encontrada.')
  return account
}

export function registerAccounts(app: FastifyInstance, db: Database, authorize: Authorize) {
  app.post('/v1/accounts', { schema: contract({
    summary: 'Criar conta zerada', scope: 'accounts:write', body: newAccount,
    example: {}, output: accountOutput, status: 201,
  }) }, async (request, reply) => {
    const clientId = await authorize(request, 'accounts:write')
    newAccount.parse(request.body)
    const account = await db.insertInto('accounts').values({ client_id: clientId })
      .returning(fields).executeTakeFirstOrThrow()
    return reply.code(201).header('Location', `/v1/accounts/${account.id}`).send(account)
  })

  app.get('/v1/accounts', { schema: contract({
    summary: 'Listar contas', scope: 'accounts:read',
    output: z.object({ items: z.array(accountOutput) }),
  }) }, async request => {
    const clientId = await authorize(request, 'accounts:read')
    const items = await db.selectFrom('accounts').select(fields)
      .where('client_id', '=', clientId).where('kind', '=', 'CUSTOMER')
      .orderBy('created_at').orderBy('id').execute()
    return { items }
  })

  app.get('/v1/accounts/:id', { schema: contract({
    summary: 'Consultar conta', scope: 'accounts:read', params: pathId, output: accountOutput, errors: [404],
  }) }, async request => {
    const clientId = await authorize(request, 'accounts:read')
    return ownedAccount(db, clientId, request.params)
  })

  app.get('/v1/accounts/:id/statement', { schema: contract({
    summary: 'Consultar extrato em ordem decrescente', scope: 'accounts:read', params: pathId,
    querystring: statementQuery, output: statementOutput, errors: [404],
  }) }, async request => {
    const client = await authorize(request, 'accounts:read')
    const account = await ownedAccount(db, client, request.params)
    const { cursor, limit } = statementQuery.parse(request.query)
    const { rows } = await sql<{
      id: number, transferId: string, direction: 'D' | 'C', amountCents: number,
      balanceAfterCents: number, createdAt: Date
    }>`
      SELECT id, transfer_id AS "transferId", direction, amount_cents AS "amountCents",
        balance_after_cents AS "balanceAfterCents", created_at AS "createdAt"
      FROM ledger_entries WHERE account_id = ${account.id}
        ${cursor ? sql`AND id < ${cursor}` : sql``}
      ORDER BY id DESC LIMIT ${limit + 1}
    `.execute(db)
    const items = rows.slice(0, limit)
    return { items, nextCursor: rows.length > limit ? String(items.at(-1)?.id) : null }
  })
}

const statementQuery = z.object({
  cursor: z.string().regex(/^[1-9]\d*$/).transform(Number).refine(Number.isSafeInteger).optional(),
  limit: z.string().regex(/^([1-9]\d?|100)$/).default('20').transform(Number),
}).strict()

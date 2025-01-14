import { createHash } from 'node:crypto'
import { sql } from 'kysely'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'

interface Deposit {
  accountId: string
  amountCents: number
}

export interface Receipt {
  id: string
  type: 'DEPOSIT' | 'TRANSFER'
  amountCents: number
  createdAt: string
}

interface Account {
  daily_limit_cents: number
  balance_cents: number
  id: string
  kind: 'CUSTOMER' | 'SYSTEM'
  status: 'ACTIVE' | 'BLOCKED'
  client_id: string | null
}

async function reserve(db: Database, client: string, key: string, hash: Buffer) {
  const inserted = await sql`
    INSERT INTO idempotency_keys (client_id, key, request_hash)
    VALUES (${client}, ${key}, ${hash})
    ON CONFLICT DO NOTHING RETURNING key
  `.execute(db)
  if (inserted.rows.length) return

  // READ COMMITTED sees the winning transaction in this new statement.
  const [saved] = (await sql<{
    request_hash: Buffer, response_body: Receipt, response_status: number
  }>`
    SELECT request_hash, response_body, response_status FROM idempotency_keys
    WHERE client_id = ${client} AND key = ${key}
  `.execute(db)).rows
  if (!saved) throw new Problem(409, 'operation-busy', 'Tente novamente com a mesma chave.')
  if (!saved.request_hash.equals(hash)) {
    throw new Problem(422, 'idempotency-key-reused', 'Chave já usada para outro pedido.')
  }
  if (!saved.response_body || saved.response_status !== 201) throw new Error('Missing receipt')
  return saved.response_body
}

async function postEntries(db: Database, transfer: string, debit: string, credit: string, amount: number) {
  const balances = await sql<{ id: string, balance_cents: number }>`
    UPDATE accounts SET balance_cents = balance_cents +
      CASE WHEN id = ${debit} THEN -${amount}::bigint ELSE ${amount}::bigint END
    WHERE id IN (${debit}, ${credit}) RETURNING id, balance_cents
  `.execute(db)
  const after = new Map(balances.rows.map(row => [row.id, row.balance_cents]))
  await sql`
    INSERT INTO ledger_entries (transfer_id, account_id, direction, amount_cents, balance_after_cents)
    VALUES (${transfer}, ${debit}, 'D', ${amount}, ${after.get(debit)}),
           (${transfer}, ${credit}, 'C', ${amount}, ${after.get(credit)})
  `.execute(db)
}

type Movement =
  | ({ type: 'DEPOSIT' } & Deposit)
  | { type: 'TRANSFER', fromAccountId: string, toKey: string, amountCents: number, description?: string }

const missing = () => new Problem(404, 'account-not-found', 'Conta não encontrada.')

async function resolveAccounts(tx: Database, client: string, input: Movement) {
  if (input.type === 'DEPOSIT') {
    const system = await tx.selectFrom('accounts').select('id').where('kind', '=', 'SYSTEM')
      .executeTakeFirstOrThrow()
    return { from: system.id, to: input.accountId }
  }
  const payer = await tx.selectFrom('accounts').select('id').where('id', '=', input.fromAccountId)
    .where('client_id', '=', client).where('kind', '=', 'CUSTOMER').executeTakeFirst()
  if (!payer) throw missing()
  const target = await tx.selectFrom('pix_keys').select('account_id')
    .where('key', '=', input.toKey).executeTakeFirst()
  if (!target) throw new Problem(422, 'key-not-found', 'Chave não encontrada.')
  if (payer.id === target.account_id) throw new Problem(422, 'same-account', 'Contas devem ser distintas.')
  return { from: payer.id, to: target.account_id }
}

export async function dailySpending(db: Database, id: string, instant: Date) {
  const [sum] = (await sql<{ total: number }>`
    WITH day AS (
      SELECT (${instant}::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date AS local_date
    )
    SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total FROM transfers, day
    WHERE debit_account_id = ${id} AND type = 'TRANSFER'
      AND created_at >= local_date::timestamp AT TIME ZONE 'America/Sao_Paulo'
      AND created_at < (local_date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'
  `.execute(db)).rows
  if (!sum) throw new Error('Missing daily sum')
  return sum.total
}

export function createDeposit(db: Database, client: string, key: string, input: Deposit) {
  return createTransfer(db, client, key, { type: 'DEPOSIT', ...input, accountId: input.accountId.toLowerCase() })
}

export async function createTransfer(db: Database, client: string, key: string, input: Movement) {
  const amount = input.amountCents
  const description = input.type === 'TRANSFER' ? input.description : undefined
  const canonical = input.type === 'DEPOSIT' ? [input.type, input.accountId, amount]
    : [input.type, input.fromAccountId, input.toKey, amount, description]
  const hash = createHash('sha256').update(JSON.stringify(canonical)).digest()
  try {
    return await db.transaction().setIsolationLevel('read committed').execute(async tx => {
      await sql`SET LOCAL lock_timeout = '2s'`.execute(tx)
      const replay = await reserve(tx, client, key, hash)
      if (replay) return replay

      const { from, to } = await resolveAccounts(tx, client, input)
      const { rows } = await sql<Account>`
        SELECT id, kind, status, client_id, balance_cents, daily_limit_cents FROM accounts
        WHERE id IN (${from}, ${to})
        ORDER BY id FOR NO KEY UPDATE
      `.execute(tx)
      const debit = rows.find(row => row.id === from)
      const credit = rows.find(row => row.id === to)
      if (!debit || credit?.kind !== 'CUSTOMER') throw missing()
      if (input.type === 'DEPOSIT' ? debit.kind !== 'SYSTEM'
        : debit.kind !== 'CUSTOMER' || debit.client_id !== client) throw missing()
      if (debit.status !== 'ACTIVE' || credit.status !== 'ACTIVE') {
        throw new Problem(422, 'account-blocked', 'Conta bloqueada.')
      }

      if (debit.kind === 'CUSTOMER' && debit.balance_cents < amount) {
        throw new Problem(422, 'insufficient-funds', 'Saldo insuficiente.')
      }
      const instant = new Date()
      if (input.type === 'TRANSFER') {
        const spent = await dailySpending(tx, debit.id, instant)
        if (amount > debit.daily_limit_cents - spent) {
          throw new Problem(422, 'daily-limit-exceeded', 'Limite diário excedido.')
        }
      }
      const [movement] = (await sql<{ id: string, created_at: Date }>`
        INSERT INTO transfers (type, debit_account_id, credit_account_id, amount_cents, description, created_at)
        VALUES (${input.type}, ${debit.id}, ${credit.id}, ${amount}, ${description ?? null}, ${instant})
        RETURNING id, created_at
      `.execute(tx)).rows
      if (!movement) throw new Error('Missing transfer')
      await postEntries(tx, movement.id, debit.id, credit.id, amount)
      const receipt: Receipt = {
        id: movement.id, type: input.type, amountCents: amount, createdAt: movement.created_at.toISOString(),
      }
      const event = { transferId: movement.id, debitAccountId: from, creditAccountId: to, amountCents: amount }
      await sql`
        INSERT INTO outbox_events (type, payload) VALUES (${input.type.toLowerCase() + '.created'}, ${JSON.stringify(event)}::jsonb)
      `.execute(tx)
      await sql`
        UPDATE idempotency_keys SET response_status = 201, response_body = ${JSON.stringify(receipt)}::jsonb
        WHERE client_id = ${client} AND key = ${key}
      `.execute(tx)
      return receipt
    })
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === '55P03') {
      throw new Problem(409, 'operation-busy', 'Tente novamente com a mesma chave.')
    }
    throw error
  }
}

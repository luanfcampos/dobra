import { createHash } from 'node:crypto'
import { sql } from 'kysely'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'

interface Deposit {
  accountId: string
  amountCents: number
}

interface Receipt {
  id: string
  type: 'DEPOSIT'
  amountCents: number
  createdAt: string
}

interface Account {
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

export async function createDeposit(db: Database, client: string, key: string, input: Deposit) {
  const accountId = input.accountId.toLowerCase()
  const amount = input.amountCents
  const hash = createHash('sha256').update(JSON.stringify(['DEPOSIT', accountId, amount])).digest()
  try {
    return await db.transaction().setIsolationLevel('read committed').execute(async tx => {
      await sql`SET LOCAL lock_timeout = '2s'`.execute(tx)
      const replay = await reserve(tx, client, key, hash)
      if (replay) return replay

      const { rows } = await sql<Account>`
        SELECT id, kind, status, client_id FROM accounts
        WHERE kind = 'SYSTEM' OR id = ${accountId}
        ORDER BY id FOR NO KEY UPDATE
      `.execute(tx)
      const debit = rows.find(row => row.kind === 'SYSTEM')
      const credit = rows.find(row => row.kind === 'CUSTOMER' && row.id === accountId)
      if (!debit) throw new Error('Missing SYSTEM')
      if (!credit) throw new Problem(404, 'account-not-found', 'Conta não encontrada.')
      if (debit.status !== 'ACTIVE' || credit.status !== 'ACTIVE') {
        throw new Problem(422, 'account-blocked', 'Conta bloqueada.')
      }

      const [movement] = (await sql<{ id: string, created_at: Date }>`
        INSERT INTO transfers (type, debit_account_id, credit_account_id, amount_cents, created_at)
        VALUES ('DEPOSIT', ${debit.id}, ${credit.id}, ${amount}, clock_timestamp())
        RETURNING id, created_at
      `.execute(tx)).rows
      if (!movement) throw new Error('Missing transfer')
      await postEntries(tx, movement.id, debit.id, credit.id, amount)
      const receipt: Receipt = {
        id: movement.id, type: 'DEPOSIT', amountCents: amount, createdAt: movement.created_at.toISOString(),
      }
      const event = { transferId: movement.id, accountId, clientId: credit.client_id, amountCents: amount }
      await sql`
        INSERT INTO outbox_events (type, payload) VALUES ('deposit.created', ${JSON.stringify(event)}::jsonb)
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

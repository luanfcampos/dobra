import { sql } from 'kysely'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Database } from '../../db.ts'
import { logger } from '../../infra/logger.ts'

export async function reconcile(db: Database) {
  const [counts] = (await sql<{ balances: number, total: number, negative: number, pairs: number }>`
    SELECT
      (SELECT COUNT(*) FROM (
        SELECT a.id FROM accounts a LEFT JOIN ledger_entries e ON e.account_id=a.id
        GROUP BY a.id HAVING a.balance_cents <> COALESCE(SUM(
          CASE e.direction WHEN 'C' THEN e.amount_cents ELSE -e.amount_cents END),0)
      ) mismatches) AS balances,
      (SELECT COALESCE(SUM(balance_cents),0)::bigint FROM accounts) AS total,
      (SELECT COUNT(*) FROM accounts WHERE kind='CUSTOMER' AND balance_cents < 0) AS negative,
      (SELECT COUNT(*) FROM transfers t WHERE NOT EXISTS (
        SELECT 1 FROM ledger_entries d JOIN ledger_entries c ON c.transfer_id=d.transfer_id
        WHERE d.transfer_id=t.id AND d.direction='D' AND c.direction='C'
          AND d.account_id=t.debit_account_id AND c.account_id=t.credit_account_id
          AND d.amount_cents=t.amount_cents AND c.amount_cents=t.amount_cents
       )) AS pairs
  `.execute(db)).rows
  if (!counts) throw new Error('Missing reconciliation result')
  return counts
}

export async function reconcileOnce(db: Database, alert: (counts: Awaited<ReturnType<typeof reconcile>>) => void =
  counts => logger.error(counts, 'Ledger reconciliation failed')) {
  const counts = await reconcile(db)
  if (Object.values(counts).some(value => value !== 0)) alert(counts)
  return counts
}

export async function maintainLedger(db: Database, signal: AbortSignal) {
  while (!signal.aborted) {
    try { await reconcileOnce(db) } catch { logger.error('Ledger reconciliation unavailable') }
    await sleep(3600000, undefined, { signal, ref: false }).catch(() => {})
  }
}

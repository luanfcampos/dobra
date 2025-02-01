import { logger } from '../../infra/logger.ts'
import { sql } from 'kysely'
import { setTimeout } from 'node:timers/promises'
import type { Database } from '../../db.ts'

export async function pruneKeys(db: Database, limit = 500) {
  const deleted = await sql`
    WITH expired AS (
      SELECT client_id, key FROM idempotency_keys
      WHERE created_at < now() - interval '168 hours' AND response_status IS NOT NULL
      ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    DELETE FROM idempotency_keys k USING expired e
    WHERE k.client_id = e.client_id AND k.key = e.key
  `.execute(db)
  return Number(deleted.numAffectedRows)
}

export async function maintainKeys(db: Database, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (await pruneKeys(db) === 500) continue
    } catch {
      logger.error('Idempotency cleanup failed')
    }
    await setTimeout(3600000, undefined, { signal, ref: false }).catch(() => {})
  }
}

import { sql } from 'kysely'
import type { Database } from '../../db.ts'

export async function routeBatch(db: Database) {
  return db.transaction().execute(async tx => {
    const events = await sql<{ id: string }>`
      SELECT id FROM outbox_events WHERE published_at IS NULL AND routed_at IS NULL
      ORDER BY created_at, id LIMIT 100 FOR UPDATE SKIP LOCKED
    `.execute(tx)
    if (!events.rows.length) return 0
    const ids = events.rows.map(row => row.id)
    await sql`
      INSERT INTO webhook_deliveries (event_id, endpoint_id)
      SELECT DISTINCT e.id, w.id FROM outbox_events e
      JOIN transfers t ON t.id = (e.payload->>'transferId')::uuid
      JOIN accounts a ON a.id IN (t.debit_account_id, t.credit_account_id)
      JOIN webhook_endpoints w ON w.client_id = a.client_id
      WHERE e.id = ANY(${ids}::uuid[]) AND w.active AND w.created_at <= e.created_at
      ON CONFLICT DO NOTHING
    `.execute(tx)
    await sql`
      UPDATE outbox_events e SET routed_at = clock_timestamp(),
        published_at = CASE WHEN NOT EXISTS (
          SELECT 1 FROM webhook_deliveries d WHERE d.event_id = e.id
        ) THEN clock_timestamp() END
      WHERE e.id = ANY(${ids}::uuid[])
    `.execute(tx)
    return ids.length
  })
}

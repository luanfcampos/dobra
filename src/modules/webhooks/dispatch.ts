import { traced } from '../../infra/telemetry.ts'
import { sql } from 'kysely'
import type { Database, DeliveryStatus } from '../../db.ts'
import type { Publish, Task } from '../../infra/publish.ts'
import { deadLetters, deliveries } from '../../infra/rabbit.ts'

export async function dispatchNext(db: Database, send: Publish, now = new Date()) {
  return db.transaction().execute(async tx => {
    const [row] = (await sql<Task & { attempts: number, status: DeliveryStatus }>`
      SELECT event_id AS "eventId", endpoint_id AS "endpointId", attempts, status
      FROM webhook_deliveries
      WHERE (dispatch_pending AND next_attempt_at <= ${now})
         OR (status = 'PENDING' AND lease_until <= ${now})
      ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED
    `.execute(tx)).rows
    if (!row) return false
    const { eventId, endpointId, attempts } = row
    const terminal = row.status === 'DEAD' || attempts >= 5
    const [event] = (await sql<{ traceparent: string | null }>`
      SELECT traceparent FROM outbox_events WHERE id = ${eventId}
    `.execute(tx)).rows
    await traced('webhook.dispatch', { traceparent: event?.traceparent }, () =>
      send(terminal ? deadLetters : deliveries, { eventId, endpointId }))
    await sql`
      UPDATE webhook_deliveries SET dispatch_pending = false, lease_until = NULL,
        status = ${terminal ? 'DEAD' : 'PENDING'}
      WHERE event_id = ${eventId} AND endpoint_id = ${endpointId}
    `.execute(tx)
    return true
  })
}

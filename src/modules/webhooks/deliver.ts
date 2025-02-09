import { sql } from 'kysely'
import type { Database } from '../../db.ts'
import type { Task } from '../../infra/publish.ts'
import { decryptSecret } from './secrets.ts'
import { sendWebhook, type DeliveryOptions } from './send.ts'

interface Claim {
  attempts: number
  url: string
  secret_encrypted: Buffer
  type: string
  payload: unknown
}

export async function deliver(db: Database, key: Buffer, task: Task, options: DeliveryOptions = {}) {
  const { eventId, endpointId } = task
  const now = options.now?.() ?? new Date()
  const [claim] = (await sql<Claim>`
    UPDATE webhook_deliveries d SET attempts = attempts + 1,
      lease_until = ${now}::timestamptz + interval '30 seconds'
    FROM webhook_endpoints w, outbox_events e
    WHERE d.event_id = ${eventId} AND d.endpoint_id = ${endpointId}
      AND w.id = d.endpoint_id AND e.id = d.event_id AND w.active
      AND d.status = 'PENDING' AND d.attempts < 5 AND d.next_attempt_at <= ${now}
      AND (d.lease_until IS NULL OR d.lease_until <= ${now})
    RETURNING d.attempts, w.url, w.secret_encrypted, e.type, e.payload
  `.execute(db)).rows
  if (!claim) return
  const secret = decryptSecret(endpointId, key, claim.secret_encrypted)
  const code = await sendWebhook(claim.url, secret, {
    id: eventId, type: claim.type, data: claim.payload,
  }, options)
  if (code < 200 || code >= 300) throw new Error('Unsuccessful response')
  await sql`
    UPDATE webhook_deliveries SET status = 'DELIVERED', last_status_code = ${code}, lease_until = NULL
    WHERE event_id = ${eventId} AND endpoint_id = ${endpointId}
      AND attempts = ${claim.attempts} AND status = 'PENDING'
  `.execute(db)
}

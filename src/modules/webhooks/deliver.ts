import { sql } from 'kysely'
import type { Database } from '../../db.ts'
import type { Task } from '../../infra/publish.ts'
import { decryptSecret } from './secrets.ts'
import { sendWebhook, type DeliveryOptions } from './send.ts'

const delays = [10000, 60000, 300000, 1800000]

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
  await sql`
    UPDATE webhook_deliveries d SET status='DEAD', dispatch_pending=true,
      next_attempt_at=${now}, lease_until=NULL
    FROM webhook_endpoints w
    WHERE d.event_id=${eventId} AND d.endpoint_id=${endpointId}
      AND w.id=d.endpoint_id AND NOT w.active AND d.status='PENDING'
      AND (d.lease_until IS NULL OR d.lease_until <= ${now})
  `.execute(db)
  const [claim] = (await sql<Claim>`
    UPDATE webhook_deliveries d SET attempts = attempts + 1, dispatch_pending = false,
      lease_until = ${now}::timestamptz + interval '30 seconds'
    FROM webhook_endpoints w, outbox_events e
    WHERE d.event_id = ${eventId} AND d.endpoint_id = ${endpointId}
      AND w.id = d.endpoint_id AND e.id = d.event_id AND w.active
      AND d.status = 'PENDING' AND d.attempts < 5 AND (d.attempts = 0 OR d.next_attempt_at <= ${now})
      AND (d.lease_until IS NULL OR d.lease_until <= ${now})
    RETURNING d.attempts, w.url, w.secret_encrypted, e.type, e.payload
  `.execute(db)).rows
  if (!claim) return
  let code: number | null = null
  try {
    const secret = decryptSecret(endpointId, key, claim.secret_encrypted)
    code = await sendWebhook(claim.url, secret, {
      id: eventId, type: claim.type, data: claim.payload,
    }, options)
  } catch {
    // Network and decryption failures must not leak the URL, payload or credentials.
  }
  const success = code !== null && code >= 200 && code < 300
  const status = success ? 'DELIVERED' : claim.attempts === 5 ? 'DEAD' : 'PENDING'
  const delay = status === 'PENDING' ? delays[claim.attempts - 1]! : 0
  const next = new Date((options.now?.() ?? new Date()).getTime() + delay)
  await sql`
    UPDATE webhook_deliveries SET status = ${status}, last_status_code = ${code}, lease_until = NULL,
      next_attempt_at = ${next}, dispatch_pending = ${!success}
    WHERE event_id = ${eventId} AND endpoint_id = ${endpointId}
      AND attempts = ${claim.attempts} AND status = 'PENDING'
  `.execute(db)
}

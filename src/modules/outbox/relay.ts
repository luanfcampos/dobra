import { traced } from '../../infra/telemetry.ts'
import { dispatchNext } from '../webhooks/dispatch.ts'
import { sql } from 'kysely'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Database } from '../../db.ts'
import { deliveries } from '../../infra/rabbit.ts'
import type { Publish, Task } from '../../infra/publish.ts'
import { routeBatch } from './route.ts'

export async function publishNext(db: Database, send: Publish) {
  return db.transaction().execute(async tx => {
    const [event] = (await sql<{ id: string, traceparent: string | null }>`
      SELECT id, traceparent FROM outbox_events WHERE published_at IS NULL AND routed_at IS NOT NULL
      ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
    `.execute(tx)).rows
    if (!event) return false
    const tasks = await sql<Task>`
      SELECT event_id AS "eventId", endpoint_id AS "endpointId"
      FROM webhook_deliveries WHERE event_id = ${event.id} AND status = 'PENDING'
      ORDER BY endpoint_id
    `.execute(tx)
    for (const task of tasks.rows) await traced('outbox.publish', { traceparent: event.traceparent }, () => send(deliveries, task))
    await sql`UPDATE outbox_events SET published_at = clock_timestamp() WHERE id = ${event.id}`.execute(tx)
    return true
  })
}

export async function relay(db: Database, send: Publish, signal: AbortSignal, observe?: () => Promise<void>) {
  let nextObservation = 0
  while (!signal.aborted) {
    if (observe && Date.now() >= nextObservation) {
      await observe()
      nextObservation = Date.now() + 10000
    }
    await routeBatch(db)
    let count = 0
    while (count < 100 && !signal.aborted) {
      const scheduled = await dispatchNext(db, send)
      const initial = await publishNext(db, send)
      if (!scheduled && !initial) break
      count++
    }
    if (!count) await sleep(500, undefined, { signal }).catch(() => {})
  }
}

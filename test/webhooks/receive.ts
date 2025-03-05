import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'kysely'
import type { ConfirmChannel } from 'amqplib'
import type { Database } from '../../src/db.ts'
import { consume } from '../../src/modules/webhooks/consumer.ts'
import { resolve } from './setup.ts'

export async function receive(channel: ConfirmChannel, db: Database, key: Buffer, secrets: string[], eventId: string) {
  const remaining = new Set(secrets)
  const stop = new AbortController()
  let calls = 0
  const running = consume(channel, db, key, stop.signal, {
    resolve,
    transport: async ({ body, headers }) => {
      calls++
      if (JSON.parse(body.toString()).id !== eventId || headers['webhook-id'] !== eventId) return 400
      for (const secret of remaining) {
        const digest = createHmac('sha256', Buffer.from(secret.slice(6), 'base64'))
          .update(eventId + '.' + headers['webhook-timestamp'] + '.').update(body).digest('base64')
        if (headers['webhook-signature'] === 'v1,' + digest) {
          remaining.delete(secret)
          return 204
        }
      }
      return 403
    },
  })
  try {
    for (let i = 0; i < 100; i++) {
      const delivered = await sql`SELECT endpoint_id FROM webhook_deliveries
        WHERE event_id = ${eventId} AND status = 'DELIVERED' AND last_status_code = 204`.execute(db)
      if (delivered.rows.length === secrets.length) return
      await sleep(50)
    }
    assert.fail('Delivery did not complete')
  } finally {
    stop.abort()
    await running
    assert.equal(remaining.size, 0)
    assert.equal(calls, secrets.length)
  }
}

#!/bin/sh
set -eu
case "${COMPOSE_PROJECT_NAME:-}" in
  dobraload*) ;;
  *) echo 'Use the dedicated load project' >&2; exit 1 ;;
esac
docker compose exec -T api node --experimental-strip-types --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import amqp from 'amqplib'
import { connect } from './src/db.ts'
import { deadLetters } from './src/infra/rabbit.ts'
import { reconcile } from './src/modules/transfers/reconcile.ts'
import { sql } from 'kysely'
const db = connect(process.env.DATABASE_URL)
try {
  const deadline = performance.now() + 60000
  while (await db.selectFrom('outbox_events').select('id').where('published_at', 'is', null)
    .limit(1).executeTakeFirst()) {
    assert(performance.now() < deadline, 'Outbox did not drain')
    await sleep(100)
  }
  const result = await reconcile(db)
  assert.deepEqual(result, { balances: 0, total: 0, negative: 0, pairs: 0 })
  const [counts] = (await sql`
    SELECT (SELECT count(*) FROM transfers WHERE type='TRANSFER') AS transfers,
      (SELECT count(*) FROM transfers WHERE type='DEPOSIT') AS deposits,
      (SELECT count(*) FROM ledger_entries) AS entries,
      (SELECT count(*) FROM outbox_events) AS events,
      (SELECT count(*) FROM idempotency_keys) AS receipts,
      (SELECT count(*) FROM outbox_events WHERE published_at IS NULL) AS pending,
      (SELECT count(*) FROM transfers t WHERE NOT EXISTS (
        SELECT 1 FROM outbox_events e WHERE (e.payload->>'transferId')::uuid = t.id
          AND e.type = lower(t.type) || '.created'
      )) + (SELECT count(*) FROM transfers t WHERE NOT EXISTS (
        SELECT 1 FROM idempotency_keys k WHERE (k.response_body->>'id')::uuid = t.id
          AND k.response_status = 201
      )) AS missing,
      (SELECT floor(extract(epoch FROM max(published_at)) * 1000)::bigint
        FROM outbox_events) AS "lastPublishedMs"
  `.execute(db)).rows
  assert.equal(counts.entries, 2*(counts.transfers+counts.deposits))
  assert.equal(counts.events, counts.transfers+counts.deposits)
  assert.equal(counts.receipts, counts.events)
  assert.equal(counts.missing, 0)
  assert.equal(counts.pending, 0)
  const broker = await amqp.connect(process.env.RABBITMQ_URL, { timeout: 5000 })
  try {
    const channel = await broker.createChannel()
    const { messageCount: dead } = await channel.checkQueue(deadLetters)
    assert.equal(dead, 0)
    console.log(JSON.stringify({ ...result, ...counts, dead }))
  } finally { await broker.close() }
} finally { await db.destroy() }
JS

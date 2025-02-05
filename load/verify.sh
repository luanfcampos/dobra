#!/bin/sh
set -eu
case "${COMPOSE_PROJECT_NAME:-}" in
  dobraload*) ;;
  *) echo 'Use the dedicated load project' >&2; exit 1 ;;
esac
docker compose exec -T api node --experimental-strip-types --input-type=module - <<'JS'
import assert from 'node:assert/strict'
import { connect } from './src/db.ts'
import { reconcile } from './src/modules/transfers/reconcile.ts'
import { sql } from 'kysely'
const db = connect(process.env.DATABASE_URL)
try {
  const result = await reconcile(db)
  assert.deepEqual(result, { balances: 0, total: 0, negative: 0, pairs: 0 })
  const [counts] = (await sql`
    SELECT (SELECT count(*) FROM transfers WHERE type='TRANSFER') AS transfers,
      (SELECT count(*) FROM transfers WHERE type='DEPOSIT') AS deposits,
      (SELECT count(*) FROM ledger_entries) AS entries,
      (SELECT count(*) FROM outbox_events) AS events
  `.execute(db)).rows
  assert.equal(counts.entries, 2*(counts.transfers+counts.deposits))
  assert.equal(counts.events, counts.transfers+counts.deposits)
  console.log(JSON.stringify({ ...result, ...counts }))
} finally { await db.destroy() }
JS

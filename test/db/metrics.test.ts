import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'
import { pendingAge } from '../../src/infra/telemetry.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'

test('measures the age of the oldest unpublished event', async t => {
  const { account, db, owner } = await payments(t)
  await account(100)
  await sql`UPDATE outbox_events SET created_at = now() - interval '60 seconds'`.execute(owner)
  assert.ok(await pendingAge(db) >= 60)
  await routeBatch(db)
  assert.equal(await pendingAge(db), 0)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { deliver } from '../../src/modules/webhooks/deliver.ts'
import { setup, resolve } from './setup.ts'

test('two concurrent claims and a terminal replay make one HTTP call', async t => {
  const { db, webhookKey, task } = await setup(t)
  let calls = 0
  const run = () => deliver(db, webhookKey, task, {
    resolve, transport: async () => { calls++; return 204 },
  })
  await Promise.all([run(), run()])
  await run()
  assert.equal(calls, 1)
  const state = await sql`SELECT status, attempts, last_status_code FROM webhook_deliveries`.execute(db)
  assert.deepEqual(state.rows, [{ status: 'DELIVERED', attempts: 1, last_status_code: 204 }])
})

test('records redirects as failures instead of following them', async t => {
  const { db, webhookKey, task } = await setup(t)
  let calls = 0
  await deliver(db, webhookKey, task, {
    resolve, transport: async () => { calls++; return 302 },
  })
  assert.equal(calls, 1)
  const state = await sql`SELECT status, attempts, last_status_code, dispatch_pending FROM webhook_deliveries`.execute(db)
  assert.deepEqual(state.rows, [{ status: 'PENDING', attempts: 1, last_status_code: 302, dispatch_pending: true }])
})

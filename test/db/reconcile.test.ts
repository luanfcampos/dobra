import assert from 'node:assert/strict'
import test from 'node:test'
import { payments } from '../payments.ts'
import { reconcileOnce } from '../../src/modules/transfers/reconcile.ts'

test('detects isolated balance drift and alerts', async t => {
  const { account, owner, db } = await payments(t)
  const a = await account(100)
  assert.deepEqual(await reconcileOnce(db), { balances: 0, total: 0, negative: 0, pairs: 0 })
  await owner.updateTable('accounts').set({ balance_cents: 101 }).where('id', '=', a.id).execute()
  const alerts: unknown[] = []
  const counts = await reconcileOnce(db, result => alerts.push(result))
  assert.deepEqual(counts, { balances: 1, total: 1, negative: 0, pairs: 0 })
  assert.deepEqual(alerts, [counts])
})

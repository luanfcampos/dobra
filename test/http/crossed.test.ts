import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'

test('executes 200 opposite transfers without deadlocks', async t => {
  const { account, pay, balance, db } = await payments(t, 60)
  const a = await account(100000)
  const b = await account(100000)
  const results = await Promise.all(Array.from({ length: 200 }, (_, i) =>
    i % 2 ? pay(a, b, 1000) : pay(b, a, 1000)))
  assert.equal(results.filter(r => r.statusCode === 201).length, 200)
  assert.equal(await balance(a), 100000)
  assert.equal(await balance(b), 100000)
  const stats = await sql`SELECT deadlocks FROM pg_stat_database WHERE datname = current_database()`.execute(db)
  assert.deepEqual(stats.rows, [{ deadlocks: 0 }])
})

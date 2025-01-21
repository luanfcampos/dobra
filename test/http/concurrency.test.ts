import assert from 'node:assert/strict'
import test from 'node:test'
import { payments } from '../payments.ts'

test('serializes competing debits before checking available funds and limits', async t => {
  const { account, owner, balance, pay } = await payments(t)
  for (const [count, initial, limit, expected, reason] of [
    [100, 50000, 100000, 50, 'insufficient-funds'],
    [20, 50000, 5000, 5, 'daily-limit-exceeded'],
  ] as const) {
    const a = await account(initial)
    const b = await account()
    await owner.updateTable('accounts').set({ daily_limit_cents: limit }).where('id', '=', a.id).execute()
    const results = await Promise.all(Array.from({ length: count }, () => pay(a, b, 1000)))
    const accepted = results.filter(r => r.statusCode === 201)
    const rejected = results.filter(r => r.statusCode === 422 && r.json().type === 'urn:dobra:problem:' + reason)
    assert.equal(accepted.length, expected)
    assert.equal(rejected.length, count - expected)
    assert.equal(await balance(a), initial - expected * 1000)
    assert.equal(await balance(b), expected * 1000)
    t.diagnostic(`${reason}: ${accepted.length} accepted, ${rejected.length} rejected`)
  }
})

import assert from 'node:assert/strict'
import test from 'node:test'
import * as fc from 'fast-check'
import { payments } from '../payments.ts'
import { reconcile } from '../../src/modules/transfers/reconcile.ts'
import { randomUUID } from 'node:crypto'

test('preserves ledger invariants across generated deposit, transfer, refund and replay sequences', async t => {
  const { app, db, admin, account, pay, balance, login } = await payments(t)
  const auth = await login('accounts:write', 'accounts:read', 'transfers:write')
  await fc.assert(fc.asyncProperty(fc.array(fc.record({
    kind: fc.constantFrom('deposit', 'transfer', 'refund', 'replay'),
    amount: fc.integer({ min: 1, max: 100 }), reverse: fc.boolean(),
  }), { minLength: 8, maxLength: 24 }), async steps => {
    const a = await account(1000, auth)
    const b = await account(1000, auth)
    const expected = new Map([[a.id, 1000], [b.id, 1000]])
    const receipts: { id: string, receiver: typeof a, payer: typeof a, remaining: number }[] = []
    const previous: (() => Promise<unknown>)[] = []
    for (const step of steps) {
      const from = step.reverse ? b : a
      const to = step.reverse ? a : b
      const key = randomUUID()
      if (step.kind === 'deposit') {
        const run = () => app.inject({ method: 'POST', url: '/v1/deposits',
          headers: { ...admin, 'idempotency-key': key }, payload: { accountId: from.id, amountCents: step.amount } })
        const result = await run()
        assert.equal(result.statusCode, 201)
        expected.set(from.id, expected.get(from.id)! + step.amount)
        previous.push(async () => assert.equal((await run()).body, result.body))
      } else if (step.kind === 'transfer') {
        const run = () => pay(from, to, step.amount, key)
        const result = await run()
        if (result.statusCode === 201) {
          assert.ok(expected.get(from.id)! >= step.amount)
          expected.set(from.id, expected.get(from.id)! - step.amount)
          expected.set(to.id, expected.get(to.id)! + step.amount)
          receipts.push({ id: result.json().id, receiver: to, payer: from, remaining: step.amount })
          previous.push(async () => assert.equal((await run()).body, result.body))
        } else assert.equal(result.statusCode, 422)
      } else if (step.kind === 'refund' && receipts.length) {
        const receipt = receipts.at(-1)!
        const run = () => app.inject({ method: 'POST', url: '/v1/transfers/' + receipt.id + '/refunds',
          headers: { ...receipt.receiver.headers, 'idempotency-key': key }, payload: { amountCents: step.amount } })
        const result = await run()
        if (result.statusCode === 201) {
          assert.ok(receipt.remaining >= step.amount)
          receipt.remaining -= step.amount
          expected.set(receipt.receiver.id, expected.get(receipt.receiver.id)! - step.amount)
          expected.set(receipt.payer.id, expected.get(receipt.payer.id)! + step.amount)
          previous.push(async () => assert.equal((await run()).body, result.body))
        } else assert.equal(result.statusCode, 422)
      } else if (previous.length) await previous.at(-1)!()
      assert.equal(await balance(a), expected.get(a.id))
      assert.equal(await balance(b), expected.get(b.id))
      assert.deepEqual(await reconcile(db), { balances: 0, total: 0, negative: 0, pairs: 0 })
    }
  }), { numRuns: 20, verbose: true })
})

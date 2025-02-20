import assert from 'node:assert/strict'
import test from 'node:test'
import fc from 'fast-check'
import { payments } from '../payments.ts'
import { reconcile } from '../../src/modules/transfers/reconcile.ts'
import { randomUUID } from 'node:crypto'

test('preserves ledger invariants across generated deposit, transfer, refund and replay sequences', async t => {
  const { app, db, admin, account, pay } = await payments(t)
  const a = await account(1000)
  const b = await account(1000)
  await fc.assert(fc.asyncProperty(fc.array(fc.record({
    kind: fc.constantFrom('deposit', 'transfer', 'refund', 'replay'),
    amount: fc.integer({ min: 1, max: 100 }), reverse: fc.boolean(),
  }), { minLength: 8, maxLength: 24 }), async steps => {
    const receipts: { id: string, receiver: typeof a }[] = []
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
        previous.push(async () => assert.equal((await run()).body, result.body))
      } else if (step.kind === 'transfer') {
        const run = () => pay(from, to, step.amount, key)
        const result = await run()
        if (result.statusCode === 201) {
          receipts.push({ id: result.json().id, receiver: to })
          previous.push(async () => assert.equal((await run()).body, result.body))
        } else assert.equal(result.statusCode, 422)
      } else if (step.kind === 'refund' && receipts.length) {
        const receipt = receipts.at(-1)!
        const run = () => app.inject({ method: 'POST', url: '/v1/transfers/' + receipt.id + '/refunds',
          headers: { ...receipt.receiver.headers, 'idempotency-key': key }, payload: { amountCents: step.amount } })
        const result = await run()
        if (result.statusCode === 201) previous.push(async () => assert.equal((await run()).body, result.body))
        else assert.equal(result.statusCode, 422)
      } else if (previous.length) await previous.at(-1)!()
      assert.deepEqual(await reconcile(db), { balances: 0, total: 0, negative: 0, pairs: 0 })
    }
  }), { numRuns: 20, verbose: true })
})

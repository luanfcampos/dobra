import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { fixture } from './fixture.ts'

export async function payments(t: TestContext, poolSize = 10) {
  const context = await fixture(t, poolSize)
  const { app, login } = context
  const admin = await login('admin')
  async function account(balance = 0, authorization?: { authorization: string }) {
    const headers = authorization ?? await login('accounts:write', 'accounts:read', 'transfers:write', 'transfers:read', 'webhooks:write')
    const created = await app.inject({ method: 'POST', url: '/v1/accounts', headers })
    assert.equal(created.statusCode, 201)
    const id: string = created.json().id
    const registered = await app.inject({ method: 'POST', url: '/v1/accounts/' + id + '/keys',
      headers, payload: { type: 'RANDOM' } })
    assert.equal(registered.statusCode, 201)
    if (balance) {
      const result = await app.inject({ method: 'POST', url: '/v1/deposits',
        headers: { ...admin, 'idempotency-key': randomUUID() }, payload: { accountId: id, amountCents: balance } })
      assert.equal(result.statusCode, 201)
    }
    return { id, headers, key: registered.json().key as string }
  }
  type Party = Awaited<ReturnType<typeof account>>
  const pay = (from: Party, to: Party, amountCents: number, key: string = randomUUID()) =>
    app.inject({ method: 'POST', url: '/v1/transfers', headers: { ...from.headers, 'idempotency-key': key },
      payload: { fromAccountId: from.id, toKey: to.key, amountCents } })
  const balance = async (party: Party) => (await app.inject({
    url: '/v1/accounts/' + party.id, headers: party.headers,
  })).json().balanceCents
  return { ...context, admin, account, pay, balance }
}

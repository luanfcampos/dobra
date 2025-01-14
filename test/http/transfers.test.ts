import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { payments } from '../payments.ts'

test('transfers by normalized key and protects the payer', async t => {
  const { account, pay, balance, owner, app: api } = await payments(t)
  const a = await account(500)
  const b = await account()
  const result = await pay(a, { ...b, key: b.key.toUpperCase() }, 200)
  assert.equal(result.statusCode, 201)
  const read = (headers: typeof a.headers) => api.inject({ url: String(result.headers.location), headers })
  for (const party of [a,b]) assert.deepEqual((await read(party.headers)).json(), result.json())
  assert.equal((await read((await account()).headers)).statusCode, 404)
  assert.equal(result.json().type, 'TRANSFER')
  assert.equal(await balance(a), 300)
  assert.equal(await balance(b), 200)
  const unknown = { ...b, key: randomUUID() }
  assert.equal((await pay({ ...a, headers: b.headers }, unknown, 1)).statusCode, 404)
  assert.equal((await pay(a, unknown, 1)).json().type, 'urn:dobra:problem:key-not-found')
  assert.equal((await pay(a, a, 1)).json().type, 'urn:dobra:problem:same-account')
  assert.equal((await pay(a, b, 301)).json().type, 'urn:dobra:problem:insufficient-funds')
  await owner.updateTable('accounts').set({ status: 'BLOCKED' }).where('id', '=', b.id).execute()
  assert.equal((await pay(a, b, 1)).json().type, 'urn:dobra:problem:account-blocked')
})

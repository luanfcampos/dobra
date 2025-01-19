import assert from 'node:assert/strict'
import test from 'node:test'
import { payments } from '../payments.ts'

test('returns statement rows only to their owner and validates page bounds', async t => {
  const { app, account } = await payments(t)
  const a = await account(100)
  const b = await account()
  const url = '/v1/accounts/' + a.id + '/statement'
  const read = (query: string) => app.inject({ url: url + '?' + query, headers: a.headers })
  assert.equal((await app.inject({ url, headers: b.headers })).statusCode, 404)
  const page = (await read('limit=100')).json()
  assert.equal(page.nextCursor, null)
  assert.equal(page.items[0].balanceAfterCents, 100)
  for (const query of ['limit=0', 'limit=101', 'cursor=abc', 'cursor=9007199254740992', 'limit=2.5']) {
    assert.equal((await read(query)).statusCode, 400)
  }
})

test('does not skip or repeat entries when a credit arrives between pages', async t => {
  const { app, pay, account } = await payments(t)
  const a = await account(100)
  const b = await account()
  const page = async (suffix: string) => (await app.inject({
    url: '/v1/accounts/' + b.id + '/statement?limit=1' + suffix, headers: b.headers,
  })).json()
  const oldest = await pay(a, b, 10)
  const next = await pay(a, b, 20)
  const first = await page('')
  assert.equal(first.items[0].transferId, next.json().id)
  const [incoming, second] = await Promise.all([
    pay(a, b, 30), page('&cursor=' + first.nextCursor),
  ])
  assert.equal(second.items[0].transferId, oldest.json().id)
  assert.equal(second.nextCursor, null)
  assert.deepEqual(await page('&cursor=' + first.nextCursor), second)
  assert.equal((await page('')).items[0].transferId, incoming.json().id)
})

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

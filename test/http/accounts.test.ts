import assert from 'node:assert/strict'
import test from 'node:test'
import { SignJWT } from 'jose'
import { randomUUID } from 'node:crypto'
import { fixture } from '../fixture.ts'

test('creates zeroed customer accounts from authorized tokens only', async t => {
  const { app, login, key } = await fixture(t)
  const headers = await login('accounts:write', 'accounts:read')
  const url = '/v1/accounts'
  const created = await app.inject({ method: 'POST', url, headers, payload: {} })
  assert.equal(created.statusCode, 201)
  const account = created.json()
  assert.deepEqual(account, { id: account.id, balanceCents: 0, dailyLimitCents: 100000, status: 'ACTIVE' })
  const path = url + '/' + account.id
  assert.equal(created.headers.location, path)
  assert.deepEqual((await app.inject({ url: path, headers })).json(), account)
  for (const field of ['kind', 'clientId', 'status', 'balanceCents', 'scopes']) {
    const result = await app.inject({ method: 'POST', url, headers, payload: { [field]: 'SYSTEM' } })
    assert.equal(result.statusCode, 400)
  }
  const reader = await login('accounts:read')
  assert.equal((await app.inject({ method: 'POST', url, headers: reader })).statusCode, 403)
  const expired = await new SignJWT({ scopes: ['accounts:read'] }).setProtectedHeader({ alg: 'HS256' })
    .setSubject(randomUUID()).setIssuer('dobra').setAudience('dobra-api')
    .setIssuedAt(Math.floor(Date.now() / 1000) - 901).setExpirationTime(Math.floor(Date.now() / 1000) - 1).sign(key)
  for (const authorization of ['', 'Bearer invalid', 'Bearer ' + expired]) {
    assert.equal((await app.inject({ url: path, headers: { authorization } })).statusCode, 401)
  }
})

test('normalizes simulated keys and enforces global uniqueness', async t => {
  const { app, login } = await fixture(t)
  async function register() {
    const headers = await login('accounts:write')
    const response = await app.inject({ method: 'POST', url: '/v1/accounts', headers })
    const url = response.headers.location + '/keys'
    return (payload: object) => app.inject({ method: 'POST', url, headers, payload })
  }
  const first = await register()
  const second = await register()
  const email = await first({ type: 'EMAIL', key: ' Ana@Example.invalid ' })
  assert.equal(email.statusCode, 201)
  assert.equal(email.json().key, 'ana@example.invalid')
  assert.equal((await second(email.json())).statusCode, 422)
  const phone = await first({ type: 'PHONE', key: '+000 (11) 2345-6789' })
  assert.equal(phone.json().key, '+0001123456789')
  assert.equal((await second(phone.json())).statusCode, 422)
  assert.match((await first({ type: 'RANDOM' })).json().key, /^[a-f0-9-]{36}$/)
  assert.equal((await first({ type: 'PHONE', key: '+551123456789' })).statusCode, 400)
  assert.equal((await first({ type: 'EMAIL', key: 'ana@other.invalid' })).statusCode, 400)
})

test('lists only the customer accounts of the authenticated client ordered by creation and id', async t => {
  const { app, login, owner } = await fixture(t)
  const first = await login('accounts:write', 'accounts:read')
  const second = await login('accounts:write', 'accounts:read')
  const reader = await login('accounts:read')
  const empty = await app.inject({ url: '/v1/accounts', headers: reader })
  assert.equal(empty.statusCode, 200)
  assert.deepEqual(empty.json(), { items: [] })

  const create = async (headers: Record<string, string>) => {
    const response = await app.inject({ method: 'POST', url: '/v1/accounts', headers })
    assert.equal(response.statusCode, 201)
    return response.json()
  }
  const older = await create(first)
  const tiedA = await create(first)
  const tiedB = await create(first)
  const foreign = await create(second)
  await owner.updateTable('accounts').set({ created_at: new Date('2025-01-01T00:00:00Z') })
    .where('id', '=', older.id).execute()
  await owner.updateTable('accounts').set({ created_at: new Date('2025-01-02T00:00:00Z') })
    .where('id', 'in', [tiedA.id, tiedB.id]).execute()

  const response = await app.inject({ url: '/v1/accounts', headers: first })
  assert.equal(response.statusCode, 200)
  const tied = [tiedA, tiedB].sort((a, b) => (a.id < b.id ? -1 : 1))
  assert.deepEqual(response.json(), { items: [older, ...tied] })
  assert.equal(response.body.includes(foreign.id), false)

  assert.equal((await app.inject({ url: '/v1/accounts' })).statusCode, 401)
  const writer = await login('accounts:write')
  assert.equal((await app.inject({ url: '/v1/accounts', headers: writer })).statusCode, 403)
  assert.equal((await app.inject({ url: '/v1/accounts', headers: { authorization: 'Bearer invalid' } })).statusCode, 401)
})

test('lists the keys of an owned account and hides foreign or missing accounts', async t => {
  const { app, login, owner } = await fixture(t)
  const holder = await login('accounts:write', 'accounts:read')
  const other = await login('accounts:read')
  const writer = await login('accounts:write')
  const created = await app.inject({ method: 'POST', url: '/v1/accounts', headers: holder })
  const id = created.json().id as string
  const emptyAccount = await app.inject({ method: 'POST', url: '/v1/accounts', headers: holder })
  const keysUrl = '/v1/accounts/' + id + '/keys'
  const empty = await app.inject({ url: '/v1/accounts/' + emptyAccount.json().id + '/keys', headers: holder })
  assert.equal(empty.statusCode, 200)
  assert.deepEqual(empty.json(), { items: [] })

  const register = async (payload: object) => {
    const response = await app.inject({ method: 'POST', url: keysUrl, headers: holder, payload })
    assert.equal(response.statusCode, 201)
    return response.json()
  }
  const email = await register({ type: 'EMAIL', key: 'ana@example.invalid' })
  const phone = await register({ type: 'PHONE', key: '+000 11 2345 6789' })
  const random = await register({ type: 'RANDOM' })
  await owner.updateTable('pix_keys').set({ created_at: new Date('2025-01-01T00:00:03Z') })
    .where('key', '=', email.key).execute()
  await owner.updateTable('pix_keys').set({ created_at: new Date('2025-01-01T00:00:01Z') })
    .where('key', '=', phone.key).execute()
  await owner.updateTable('pix_keys').set({ created_at: new Date('2025-01-01T00:00:02Z') })
    .where('key', '=', random.key).execute()

  const response = await app.inject({ url: keysUrl, headers: holder })
  assert.equal(response.statusCode, 200)
  const items = response.json().items as Record<string, unknown>[]
  assert.deepEqual(items.map(item => [item.key, item.type]), [
    [phone.key, 'PHONE'], [random.key, 'RANDOM'], [email.key, 'EMAIL'],
  ])
  for (const item of items) {
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'key', 'type'])
    assert.equal(new Date(String(item.createdAt)).toISOString(), item.createdAt)
  }
  assert.equal(response.body.includes('account_id'), false)
  assert.equal((await app.inject({ url: keysUrl })).statusCode, 401)
  assert.equal((await app.inject({ url: keysUrl, headers: { authorization: 'Bearer invalid' } })).statusCode, 401)
  assert.equal((await app.inject({ url: keysUrl, headers: writer })).statusCode, 403)
  for (const url of ['/v1/accounts/' + id + '/keys', '/v1/accounts/' + randomUUID() + '/keys']) {
    const denied = await app.inject({ url, headers: other })
    assert.equal(denied.statusCode, 404)
    assert.equal(denied.json().type, 'urn:dobra:problem:account-not-found')
    assert.equal(denied.body.includes(email.key), false)
  }
})

test('hides foreign accounts from reads and key registration', async t => {
  const { app, login } = await fixture(t)
  const owner = await login('accounts:write', 'accounts:read')
  const other = await login('accounts:write', 'accounts:read')
  const account = await app.inject({ method: 'POST', url: '/v1/accounts', headers: owner })
  const path = String(account.headers.location)
  for (const url of [path, '/v1/accounts/' + randomUUID()]) {
    const read = await app.inject({ url, headers: other })
    const write = await app.inject({
      method: 'POST', url: url + '/keys', headers: other,
      payload: { type: 'EMAIL', key: 'demo@example.invalid' },
    })
    for (const response of [read, write]) {
      assert.equal(response.statusCode, 404)
      assert.equal(response.json().type, 'urn:dobra:problem:account-not-found')
      assert.equal(response.body.includes(account.json().id), false)
    }
  }
  const registered = await app.inject({
    method: 'POST', url: path + '/keys', headers: owner,
    payload: { type: 'EMAIL', key: 'demo@example.invalid' },
  })
  assert.equal(registered.statusCode, 201)
})

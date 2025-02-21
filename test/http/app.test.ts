import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../../src/app.ts'

test('boots and serves health over HTTP', async t => {
  const app = createApp()
  t.after(() => app.close())
  const url = await app.listen({ host: '127.0.0.1', port: 0 })
  const response = await fetch(url + '/health')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'ok' })
})

test('returns safe problem details for routing, parsing and internal failures', async t => {
  const app = createApp()
  t.after(() => app.close())
  app.post('/probe', async () => { throw new Error('private-marker') })
  const responses = [
    await app.inject('/private-marker?secret=private-marker'),
    await app.inject({ method: 'POST', url: '/probe', payload: '{private-marker',
      headers: { 'content-type': 'application/json' } }),
    await app.inject({ method: 'POST', url: '/probe' }),
  ]
  for (const [index, response] of responses.entries()) {
    assert.equal(response.statusCode, [404, 400, 500][index])
    assert.match(String(response.headers['content-type']), /^application\/problem\+json/)
    assert.doesNotMatch(response.body, /private-marker|stack/)
    const body = response.json()
    assert.equal(body.status, response.statusCode)
    assert.match(body.type, /^urn:dobra:problem:/)
    assert.match(body.instance, /^urn:uuid:/)
    assert.ok(body.title && body.detail)
  }
})

import { fixture } from '../fixture.ts'

test('reports worker unavailability separately from database health', async t => {
  const { db, key, webhookKey } = await fixture(t)
  let ready = false
  const app = createApp({ db, key, webhookKey, ready: () => ready })
  t.after(() => app.close())
  assert.equal((await app.inject('/health')).statusCode, 200)
  assert.equal((await app.inject('/ready')).statusCode, 503)
  ready = true
  assert.equal((await app.inject('/ready')).statusCode, 200)
  ready = false
  assert.equal((await app.inject('/ready')).statusCode, 503)
})

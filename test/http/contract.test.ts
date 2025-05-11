import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { createApp } from '../../src/app.ts'
import { connect } from '../../src/db.ts'

test('serves Swagger UI and twelve documented operations', async t => {
  const db = connect('postgres://127.0.0.1/dobra')
  const app = createApp({ db, key: randomBytes(32), webhookKey: randomBytes(32) })
  t.after(async () => { await app.close(); await db.destroy() })
  const page = await app.inject('/docs')
  assert.equal(page.statusCode, 200)
  assert.match(page.body, /swagger-ui/i)
  const spec = (await app.inject('/docs/json')).json()
  assert.equal(spec.openapi, '3.0.3')
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, 'bearer')
  const expected = [
    'POST /v1/auth/token', 'POST /v1/accounts', 'GET /v1/accounts', 'GET /v1/accounts/{id}',
    'POST /v1/accounts/{id}/keys', 'GET /v1/accounts/{id}/keys', 'GET /v1/accounts/{id}/statement',
    'POST /v1/deposits', 'POST /v1/transfers', 'GET /v1/transfers/{id}',
    'POST /v1/transfers/{id}/refunds', 'POST /v1/webhook-endpoints',
  ]
  const actual = Object.entries(spec.paths).flatMap(([path, operations]) =>
    Object.keys(operations as object).map(method => method.toUpperCase() + ' ' + path))
  assert.deepEqual(actual.sort(), expected.sort())
  assert.ok(spec.paths["/v1/webhook-endpoints"].post)
  for (const path of Object.keys(spec.paths)) {
    const operation = spec.paths[path].get ?? spec.paths[path].post
    assert.ok(operation.responses[400].content['application/problem+json'])
    if (path !== '/v1/auth/token') assert.deepEqual(operation.security, [{ bearerAuth: [] }])
    assert.ok((operation.responses[200] ?? operation.responses[201]).content['application/json'].schema)
  }
  for (const path of ['/v1/transfers', '/v1/deposits', '/v1/transfers/{id}/refunds']) {
    const post = spec.paths[path].post
    assert.ok(post.parameters.some((p: { name: string, required: boolean }) =>
      p.name === 'Idempotency-Key' && p.required))
    assert.equal(post.responses[201].headers.Location.schema.type, 'string')
    const cents = post.requestBody.content['application/json'].schema.properties.amountCents
    assert.equal(cents.minimum, 0)
    assert.equal(cents.exclusiveMinimum, true)
    assert.equal(cents.maximum, Number.MAX_SAFE_INTEGER)
  }
  const token = spec.paths['/v1/auth/token'].post
  assert.equal(token.responses[429].headers['Retry-After'].schema.type, 'integer')
  const query = spec.paths['/v1/accounts/{id}/statement'].get.parameters
  assert.equal(query.find((p: { name: string }) => p.name === 'limit').schema.type, 'string')
})

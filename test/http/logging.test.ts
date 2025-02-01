import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'
import { createApp } from '../../src/app.ts'
import { connect } from '../../src/db.ts'
import { createLogger } from '../../src/infra/logger.ts'

test('logs only safe request metadata even for malformed requests', async t => {
  const lines: string[] = []
  const log = createLogger({ write: line => { lines.push(line) } })
  const db = connect('postgres://127.0.0.1/dobra')
  const app = createApp({ db, key: randomBytes(32), webhookKey: randomBytes(32), log })
  t.after(async () => { await app.close(); await db.destroy() })
  const marker = 'sensitive-demo-marker'
  const response = await app.inject({
    method: 'POST', url: '/v1/transfers?secret=' + marker,
    headers: { authorization: 'Bearer ' + marker, 'idempotency-key': marker },
    payload: { toKey: marker, description: marker, client_secret: marker, url: marker },
  })
  assert.equal(response.statusCode, 401)
  assert.equal(response.body.includes(marker), false)
  assert.ok(lines.length)
  assert.equal(lines.join('').includes(marker), false)
  assert.equal(JSON.parse(lines.at(-1)!).status, 401)
})

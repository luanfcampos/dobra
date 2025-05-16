import assert from 'node:assert/strict'
import test from 'node:test'
import { createApp } from '../../src/app.ts'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'

function makeTempDist() {
  const dir = mkdtempSync(join(tmpdir(), 'dobra-web-'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>App</body></html>')
  writeFileSync(join(dir, 'asset.css'), 'body{}')
  writeFileSync(join(dir, 'asset.js'), 'console.log(1)')
  return dir
}

test('serves index.html at / with correct content-type and CSP headers', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const res = await app.inject('/')
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'text/html; charset=utf-8')
  assert.match(res.headers['content-security-policy'] ?? '', /default-src 'self'/)
  assert.equal(res.headers['x-content-type-options'], 'nosniff')
  assert.equal(res.headers['referrer-policy'], 'no-referrer')
})

test('serves assets under /app/ with correct content-type and CSP headers', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const resCss = await app.inject('/app/asset.css')
  assert.equal(resCss.statusCode, 200)
  assert.equal(resCss.headers['content-type'], 'text/css; charset=utf-8')
  assert.match(resCss.headers['content-security-policy'] ?? '', /default-src 'self'/)
  assert.equal(resCss.headers['x-content-type-options'], 'nosniff')
  assert.equal(resCss.headers['referrer-policy'], 'no-referrer')

  const resJs = await app.inject('/app/asset.js')
  assert.equal(resJs.statusCode, 200)
  assert.equal(resJs.headers['content-type'], 'application/javascript; charset=utf-8')
  assert.match(resJs.headers['content-security-policy'] ?? '', /default-src 'self'/)
})

test('returns 404 for paths outside the mounted list', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const res = await app.inject('/app/does-not-exist.js')
  assert.equal(res.statusCode, 404)
})

test('blocks directory traversal attempts', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const res = await app.inject('/app/../index.html')
  assert.equal(res.statusCode, 404)
})

test('front routes are absent from OpenAPI', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const spec = (await app.inject('/docs/json')).json()
  for (const path of Object.keys(spec.paths)) {
    assert.ok(!path.startsWith('/app/') && path !== '/', `front route ${path} should not be in OpenAPI`)
  }
})

test('/docs still works with front serving enabled', async t => {
  const dist = makeTempDist()
  t.after(() => rmSync(dist, { recursive: true, force: true }))

  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: dist })
  t.after(async () => { await app.close() })

  const page = await app.inject('/docs')
  assert.equal(page.statusCode, 200)
  assert.match(page.body, /swagger-ui/i)

  const spec = (await app.inject('/docs/json')).json()
  assert.equal(spec.openapi, '3.0.3')
})

test('API starts normally without webDir and / returns 404', async t => {
  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32) })
  t.after(async () => { await app.close() })

  const res = await app.inject('/')
  assert.equal(res.statusCode, 404)
})

test('API starts when the web directory does not exist and / returns 404', async t => {
  const missing = join(tmpdir(), `dobra-missing-${randomBytes(6).toString('hex')}`)
  const app = createApp({ db: null as any, key: randomBytes(32), webhookKey: randomBytes(32), webDir: missing })
  t.after(async () => { await app.close() })

  const root = await app.inject('/')
  assert.equal(root.statusCode, 404)

  const asset = await app.inject('/app/asset.js')
  assert.equal(asset.statusCode, 404)
})
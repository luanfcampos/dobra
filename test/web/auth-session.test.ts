import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAuth, getToken, isAuthenticated, setToken } from '../../web/src/lib/auth.ts'
import { loginWithCredentials } from '../../web/src/lib/session.ts'

function forbidStorage(t: test.TestContext) {
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() { throw new Error(`${name} must not be used for credentials`) },
    })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original)
      else delete (globalThis as Record<string, unknown>)[name]
    })
  }
}

function stubFetch(t: test.TestContext, handler: typeof fetch) {
  const original = globalThis.fetch
  globalThis.fetch = handler
  t.after(() => { globalThis.fetch = original })
}

test('login keeps the token in memory and treats expires_in as seconds', async t => {
  clearAuth()
  forbidStorage(t)
  const realNow = Date.now
  let now = 1_700_000_000_000
  Date.now = () => now
  t.after(() => { Date.now = realNow; clearAuth() })

  stubFetch(t, async () => new Response(
    JSON.stringify({ access_token: 'token-1', token_type: 'Bearer', expires_in: 900 }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  ))

  await loginWithCredentials('client-id', 'client-secret')
  assert.equal(getToken(), 'token-1')
  assert.equal(isAuthenticated(), true)

  now += 899_000
  assert.equal(getToken(), 'token-1')

  now += 1_000
  assert.equal(getToken(), null)
})

test('setToken interprets the expiry in seconds', t => {
  clearAuth()
  const realNow = Date.now
  let now = 1_700_000_000_000
  Date.now = () => now
  t.after(() => { Date.now = realNow; clearAuth() })

  setToken('token-2', 900)
  now += 899_000
  assert.equal(getToken(), 'token-2')
  now += 1_000
  assert.equal(getToken(), null)
})

test('invalid credentials are rejected with a Portuguese message', async t => {
  clearAuth()
  forbidStorage(t)
  t.after(() => clearAuth())

  stubFetch(t, async () => new Response(
    JSON.stringify({
      type: 'urn:dobra:problem:unauthorized',
      title: 'Unauthorized',
      status: 401,
      detail: 'Credenciais inválidas ou ausentes.',
      instance: 'urn:uuid:00000000-0000-0000-0000-000000000000',
    }),
    { status: 401, headers: { 'content-type': 'application/problem+json' } },
  ))

  await assert.rejects(
    () => loginWithCredentials('client-id', 'wrong-secret'),
    (error: unknown) => {
      const mapped = error as { message?: unknown }
      assert.equal(typeof mapped.message, 'string')
      assert.match(mapped.message as string, /credencia|inválid/i)
      return true
    },
  )
})

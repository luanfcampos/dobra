import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAuth, getToken, setToken } from '../../web/src/lib/auth.ts'
import { api } from '../../web/src/lib/api.ts'

test('401 after login clears the token and asks to sign in again', async t => {
  clearAuth()
  t.after(() => clearAuth())
  setToken('invalid-or-expired', 900)

  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (input, init) => {
    assert.match(String(input), /\/v1\/accounts$/)
    const headers = init?.headers as Record<string, string>
    assert.equal(headers.Authorization, 'Bearer invalid-or-expired')
    return new Response(
      JSON.stringify({
        type: 'urn:dobra:problem:unauthorized',
        title: 'Unauthorized',
        status: 401,
        detail: 'Credenciais inválidas ou ausentes.',
        instance: 'urn:uuid:00000000-0000-0000-0000-000000000000',
      }),
      { status: 401, headers: { 'content-type': 'application/problem+json' } },
    )
  }

  await assert.rejects(
    () => api.getAccounts(),
    (error: unknown) => {
      const mapped = error as { message?: string; action?: string }
      assert.equal(mapped.action, 'login')
      assert.match(mapped.message ?? '', /sess[aã]o|entre novamente/i)
      return true
    },
  )
  assert.equal(getToken(), null)
})

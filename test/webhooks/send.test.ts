import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { sendWebhook } from '../../src/modules/webhooks/send.ts'

const event = { id: randomUUID(), type: 'transfer.created', data: { label: 'Almoço' } }
const key = randomBytes(32)
const secret = 'whsec_' + key.toString('base64')
const url = 'https://demo.invalid:8443/hooks'

test('signs the transmitted bytes, preserves host and revalidates DNS on every attempt', async () => {
  let calls = 0
  let lookups = 0
  const resolve = async () => ++lookups === 1 ? ['8.8.8.8'] : ['::ffff:127.0.0.1']
  const status = await sendWebhook(url, secret, event, {
    resolve,
    transport: async ({ target, body, headers }) => {
      calls++
      assert.equal(target.address, '8.8.8.8')
      assert.equal(target.host, 'demo.invalid')
      assert.equal(headers.Host, 'demo.invalid:8443')
      assert.equal(headers['webhook-id'], event.id)
      assert.equal(body.toString(), JSON.stringify(event))
      const digest = createHmac('sha256', key)
        .update(event.id + '.' + headers['webhook-timestamp'] + '.').update(body).digest('base64')
      assert.equal(headers['webhook-signature'] === 'v1,' + digest, true)
      return 302
    },
  })
  assert.equal(status, 302)
  await assert.rejects(sendWebhook(url, secret, event, {
    resolve, transport: async () => { calls++; return 204 },
  }), { statusCode: 400 })
  assert.equal(lookups, 2)
  assert.equal(calls, 1)
})

test('includes DNS lookup in the five-second HTTP deadline', async t => {
  const started = performance.now()
  let attempted = false
  await assert.rejects(sendWebhook(url, secret, event, {
    resolve: async () => { await sleep(2000); return ['8.8.8.8'] },
    transport: async ({ signal }) => {
      attempted = true
      await sleep(4000, undefined, { signal })
      return 204
    },
  }), { name: 'AbortError' })
  assert.ok(attempted)
  const elapsed = performance.now() - started
  assert.ok(elapsed >= 4900 && elapsed < 6000)
  t.diagnostic('Total deadline elapsed in ms: ' + Math.round(elapsed))
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { destination } from '../../src/modules/webhooks/destination.ts'

test('blocks local, special and metadata addresses including mapped literals', async () => {
  for (const host of ['localhost', '127.1', '0x7f000001', '10.0.0.1', '169.254.169.254',
    '168.63.129.16', '100.100.100.200', '192.0.2.1', '[::1]', '[::ffff:127.0.0.1]',
    '[fd00::1]', '[2001:db8::12]', '[3fff::7]', '[64:ff9b::7f00:1]', '[fe80::1]']) {
    await assert.rejects(destination('https://' + host, async () => ['8.8.8.8']), { statusCode: 400 })
  }
  for (const url of ['http://8.8.8.8', 'https://user:pass@8.8.8.8', 'invalid']) {
    await assert.rejects(destination(url), { statusCode: 400 })
  }
})

test('rechecks DNS and rejects every mixed response', async () => {
  const url = 'https://demo.invalid/path'
  const answers = [['8.8.8.8', '2606:4700:4700::1111'], ['127.0.0.1'], ['8.8.8.8', '::1'],
    ['::ffff:10.1.1.1', '8.8.8.8'], []]
  const resolve = async () => answers.shift()!
  assert.equal((await destination(url, resolve)).address, '8.8.8.8')
  while (answers.length) await assert.rejects(destination(url, resolve), { statusCode: 400 })
})

test('rejects URL fragments and userinfo before DNS resolution', async () => {
  let calls = 0
  const resolve = async () => { calls++; return ['8.8.8.8'] }
  for (const url of ['https://demo.invalid/hook#fragment', 'https://demo:secret@demo.invalid']) {
    await assert.rejects(destination(url, resolve), { statusCode: 400 })
  }
  assert.equal(calls, 0)
})

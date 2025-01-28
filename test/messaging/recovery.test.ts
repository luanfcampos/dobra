import assert from 'node:assert/strict'
import test from 'node:test'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { sql } from 'kysely'
import { payments } from '../payments.ts'
import { rabbit } from '../rabbit.ts'
import { deliveries } from '../../src/infra/rabbit.ts'
import { createClient } from '../../src/modules/auth/clients.ts'

test('restarts on the same database and broker after SIGKILL before publication', async t => {
  const { account, databaseUrl, owner, db, balance } = await payments(t)
  const { url, channel } = await rabbit(t)
  const a = await account()
  const { client_id } = await createClient(owner, 'Admin', ['admin'])
  await sql`INSERT INTO webhook_endpoints(client_id, url, secret_encrypted)
    SELECT client_id, 'https://demo.invalid', 'fixture' FROM accounts WHERE id=${a.id}`.execute(owner)

  async function run(pause: boolean) {
    const child = fork(new URL('./payment-child.ts', import.meta.url), [], {
      execArgv: ['--experimental-strip-types'], timeout: 20000,
    })
    const exit = once(child, 'exit')
    const message = once(child, 'message')
    child.send({ url, databaseUrl, client: client_id, accountId: a.id, pause })
    const [receipt] = await Promise.race([message, exit.then(() => { throw new Error('Premature exit') })])
    if (pause) child.kill('SIGKILL')
    assert.deepEqual(await exit, pause ? [null, 'SIGKILL'] : [0, null])
    return receipt.id
  }

  const first = await run(true)
  assert.equal(await balance(a), 900)
  assert.equal((await channel.checkQueue(deliveries)).messageCount, 0)
  const [event] = (await sql<{id: string}>`
    SELECT id FROM outbox_events WHERE published_at IS NULL AND payload->>'transferId' = ${first}
  `.execute(db)).rows
  assert.ok(event)
  assert.equal(await run(false), first)
  const msg = await channel.get(deliveries, { noAck: false })
  assert.ok(msg)
  assert.equal(JSON.parse(msg.content.toString()).eventId, event.id)
  channel.ack(msg)
  assert.equal(await balance(a), 900)
  assert.equal((await sql`SELECT * FROM transfers`.execute(db)).rows.length, 1)
  assert.equal((await sql`SELECT * FROM ledger_entries`.execute(db)).rows.length, 2)
  const published = await sql`SELECT id FROM outbox_events WHERE published_at IS NOT NULL`.execute(db)
  assert.deepEqual(published.rows, [event])
})

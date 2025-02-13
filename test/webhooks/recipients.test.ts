import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './setup.ts'
import { rabbit } from '../rabbit.ts'
import { receive } from './receive.ts'
import { publisher } from '../../src/infra/publish.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'

test('delivers one independently verified notification per participant', async t => {
  const { db, webhookKey, task, secrets } = await setup(t, true)
  const { channel } = await rabbit(t)
  assert.equal(await publishNext(db, publisher(channel)), true)
  assert.equal(secrets.size, 2)
  await receive(channel, db, webhookKey, [...secrets.values()], task.eventId)
})

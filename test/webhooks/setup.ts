import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'
import type { Task } from '../../src/infra/publish.ts'

export const resolve = async () => ['8.8.8.8']

export async function setup(t: TestContext, both = false) {
  const context = await payments(t)
  const { account, app, db, pay } = context
  const a = await account(5000)
  const b = await account()
  const secrets = new Map<string, string>()
  for (const party of both ? [a, b] : [a]) {
    const result = await app.inject({ method: 'POST', url: '/v1/webhook-endpoints',
      headers: party.headers, payload: { url: 'https://hooks.example.invalid/payments' } })
    assert.equal(result.statusCode, 201)
    secrets.set(result.json().id, result.json().secret)
  }
  assert.equal((await pay(a, b, 1000)).statusCode, 201)
  await routeBatch(db)
  const tasks = (await sql<Task>`
    SELECT event_id AS "eventId", endpoint_id AS "endpointId" FROM webhook_deliveries
  `.execute(db)).rows
  assert.equal(tasks.length, secrets.size)
  return { ...context, tasks, secrets, task: tasks[0]! }
}

import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { context, trace } from '@opentelemetry/api'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { setup } from './setup.ts'
import { rabbit } from '../rabbit.ts'
import { publisher } from '../../src/infra/publish.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'
import { deliveries } from '../../src/infra/rabbit.ts'
import { traced, traceFields } from '../../src/infra/telemetry.ts'

test('keeps request trace across SQL outbox and broker headers', async t => {
  const sdk = new NodeSDK({ traceExporter: new OTLPTraceExporter({ url: 'http://127.0.0.1:1/v1/traces' }) })
  sdk.start()
  t.after(async () => { await sdk.shutdown().catch(() => {}) })
  const { db, task } = await setup(t)
  const { channel } = await rabbit(t)
  const [event] = (await sql<{ traceparent: string }>`SELECT traceparent FROM outbox_events WHERE id=${task.eventId}`.execute(db)).rows
  assert.match(event!.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
  await publishNext(db, publisher(channel))
  const msg = await channel.get(deliveries, { noAck: false })
  assert.ok(msg)
  await traced('worker.test', msg.properties.headers ?? {}, async () => {
    assert.equal(traceFields().trace_id, event!.traceparent.split('-')[1])
    assert.ok(trace.getSpan(context.active()))
  })
  channel.ack(msg)
})

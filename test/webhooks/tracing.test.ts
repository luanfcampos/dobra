import { context, propagation } from '@opentelemetry/api'
import { traceHeaders } from '../../src/infra/telemetry.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { setup } from './setup.ts'
import { rabbit } from '../rabbit.ts'
import { receive } from './receive.ts'
import { publisher } from '../../src/infra/publish.ts'
import { publishNext } from '../../src/modules/outbox/relay.ts'

test('exports one continuous trace from HTTP through the actual worker', async t => {
  const exported: { name: string, traceId: string, spanId: string, parentSpanId?: string }[] = []
  const sdk = new NodeSDK({
    traceExporter: {
      export(spans, callback) {
        for (const span of spans) exported.push({
          name: span.name, ...span.spanContext(), parentSpanId: span.parentSpanContext?.spanId,
        })
        callback({ code: 0 })
      },
      async shutdown() {},
    },
  })
  sdk.start()
  try {
    const baggage = propagation.setBaggage(context.active(), propagation.createBaggage({ demo: { value: "private-marker" } }))
    const carrier = context.with(baggage, traceHeaders)
    assert.equal("baggage" in carrier, false)
    const { db, task, webhookKey, secrets } = await setup(t)
    const { channel } = await rabbit(t)
    const [event] = (await sql<{ traceparent: string }>`SELECT traceparent FROM outbox_events WHERE id=${task.eventId}`.execute(db)).rows
    assert.match(event!.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
    await publishNext(db, publisher(channel))
    await receive(channel, db, webhookKey, [...secrets.values()], task.eventId)
    await sdk.shutdown()
    const traceId = event!.traceparent.split('-')[1]
    const spans = exported.filter(span => span.traceId === traceId)
    const request = spans.find(span => span.name === 'http.request')
    const publish = spans.find(span => span.name === 'outbox.publish')
    const worker = spans.find(span => span.name === 'webhook.consume')
    assert.ok(request && publish && worker)
    assert.equal(publish.parentSpanId, request.spanId)
    assert.equal(worker.parentSpanId, publish.spanId)
  } finally {
    await sdk.shutdown().catch(() => {})
  }
})

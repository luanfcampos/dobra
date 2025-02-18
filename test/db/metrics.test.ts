import assert from 'node:assert/strict'
import test from 'node:test'
import { sql } from 'kysely'
import { payments } from '../payments.ts'
import { pendingAge } from '../../src/infra/telemetry.ts'
import { routeBatch } from '../../src/modules/outbox/route.ts'

test('measures the age of the oldest unpublished event', async t => {
  const { account, db, owner } = await payments(t)
  await account(100)
  await sql`UPDATE outbox_events SET created_at = now() - interval '60 seconds'`.execute(owner)
  assert.ok(await pendingAge(db) >= 60)
  await routeBatch(db)
  assert.equal(await pendingAge(db), 0)
})

import { metrics } from '@opentelemetry/api'
import { InMemoryMetricExporter, MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { recordPayment, recordLockWait, recordDeadLetterSize, observeDeadLetters, observeBacklog } from '../../src/infra/telemetry.ts'

test('exports real measurements even when telemetry is imported before SDK startup', async t => {
  const { db, account } = await payments(t)
  const exporter = new InMemoryMetricExporter(0)
  const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 60000 })
  const provider = new MeterProvider({ readers: [reader] })
  assert.equal(metrics.setGlobalMeterProvider(provider), true)
  const stopDlq = observeDeadLetters()
  const stopAge = observeBacklog(db)
  t.after(async () => { stopDlq(); stopAge(); await provider.shutdown(); metrics.disable() })
  await account(100)
  recordPayment('TRANSFER', 'success')
  recordLockWait(25, 'TRANSFER')
  recordDeadLetterSize(3)
  await provider.forceFlush()
  const names = exporter.getMetrics().flatMap(resource =>
    resource.scopeMetrics.flatMap(scope => scope.metrics.map(metric => metric.descriptor.name)))
  for (const name of ['dobra.payments', 'dobra.lock.wait', 'dobra.dlq.size', 'dobra.outbox.oldest']) assert.ok(names.includes(name), name)
})

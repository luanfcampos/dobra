import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http'
import type { Database } from '../db.ts'
import { sql } from 'kysely'
import { context, propagation, trace, metrics } from '@opentelemetry/api'
import type { Span } from '@opentelemetry/api'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

export function startTelemetry() {
  const sdk = new NodeSDK({
    serviceName: 'dobra',
    traceExporter: new OTLPTraceExporter(),
    metricReader: new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 30000 }),
  })
  sdk.start()
  return sdk
}

export const tracer = trace.getTracer('dobra')
export function traceHeaders() {
  const carrier: Record<string, string> = {}
  propagation.inject(context.active(), carrier)
  return carrier
}
export function traceFields(span?: Span) {
  const ids = (span ?? trace.getActiveSpan())?.spanContext()
  return ids ? { trace_id: ids.traceId, span_id: ids.spanId } : {}
}

export async function traced<T>(name: string, headers: Record<string, unknown>, run: () => Promise<T>) {
  const parent = propagation.extract(context.active(), headers)
  return tracer.startActiveSpan(name, {}, parent, async span => {
    try { return await run() } finally { span.end() }
  })
}

const meter = metrics.getMeter('dobra')
export const paymentResults = meter.createCounter('dobra.payments', { description: 'Payment requests by operation and result' })
export const lockWait = meter.createHistogram('dobra.lock.wait', { unit: 'ms' })
export const deadLetterSize = meter.createHistogram('dobra.dlq.size', { unit: '{message}' })

export async function pendingAge(db: Database) {
  const [row] = (await sql<{ seconds: number }>`
    SELECT COALESCE(EXTRACT(EPOCH FROM clock_timestamp() - MIN(created_at)), 0)::float8 AS seconds
    FROM outbox_events WHERE published_at IS NULL
  `.execute(db)).rows
  return Math.max(0, row?.seconds ?? 0)
}
export function observeBacklog(db: Database) {
  const gauge = meter.createObservableGauge('dobra.outbox.oldest', { unit: 's' })
  const callback: Parameters<typeof gauge.addCallback>[0] = async observation => {
    observation.observe(await pendingAge(db))
  }
  gauge.addCallback(callback)
  return () => gauge.removeCallback(callback)
}

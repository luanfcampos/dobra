import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics'
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http'
import type { Database } from '../db.ts'
import { sql } from 'kysely'
import { context, propagation, trace, metrics, isSpanContextValid, SpanStatusCode } from '@opentelemetry/api'
import type { Span } from '@opentelemetry/api'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

export function startTelemetry() {
  const sdk = new NodeSDK({
    serviceName: 'dobra',
    traceExporter: new OTLPTraceExporter(),
    metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter(), exportIntervalMillis: 30000 })],
  })
  sdk.start()
  return sdk
}

export const tracer = trace.getTracer('dobra')
export function traceHeaders() {
  const carrier: Record<string, string> = {}
  propagation.inject(context.active(), carrier)
  return carrier.traceparent ? { traceparent: carrier.traceparent } : {}
}
export function traceFields(span?: Span) {
  const ids = (span ?? trace.getActiveSpan())?.spanContext()
  return ids && isSpanContextValid(ids) ? { trace_id: ids.traceId, span_id: ids.spanId } : {}
}

export async function traced<T>(name: string, headers: Record<string, unknown>, run: () => Promise<T>) {
  const parent = propagation.extract(context.active(), headers)
  return tracer.startActiveSpan(name, {}, parent, async span => {
    try { return await run() }
    catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR })
      throw error
    } finally { span.end() }
  })
}

function createInstruments(meter: ReturnType<typeof metrics.getMeter>) {
  return {
    meter,
    paymentResults: meter.createCounter('dobra.payments', { description: 'Payment requests by operation and result' }),
    lockWait: meter.createHistogram('dobra.lock.wait', { unit: 'ms' }),
  }
}
let instruments: ReturnType<typeof createInstruments> | undefined
function activeInstruments() {
  const meter = metrics.getMeter('dobra')
  if (!instruments || instruments.meter !== meter) instruments = createInstruments(meter)
  return instruments
}

export function recordPayment(operation: string, result: string) {
  activeInstruments().paymentResults.add(1, { operation, result })
}
export function recordLockWait(duration: number, operation: string) {
  activeInstruments().lockWait.record(duration, { operation })
}

let deadLetterCount: number | undefined
export function recordDeadLetterSize(count: number | undefined) {
  deadLetterCount = count
}
export function observeDeadLetters() {
  const gauge = metrics.getMeter('dobra').createObservableGauge('dobra.dlq.size', { unit: '{message}' })
  const callback: Parameters<typeof gauge.addCallback>[0] = observation => {
    if (deadLetterCount !== undefined) observation.observe(deadLetterCount)
  }
  gauge.addCallback(callback)
  return () => gauge.removeCallback(callback)
}

export async function pendingAge(db: Database) {
  const [row] = (await sql<{ seconds: number }>`
    SELECT COALESCE(EXTRACT(EPOCH FROM clock_timestamp() - MIN(created_at)), 0)::float8 AS seconds
    FROM outbox_events WHERE published_at IS NULL
  `.execute(db)).rows
  return Math.max(0, row?.seconds ?? 0)
}
export function observeBacklog(db: Database) {
  const gauge = metrics.getMeter('dobra').createObservableGauge('dobra.outbox.oldest', { unit: 's' })
  const callback: Parameters<typeof gauge.addCallback>[0] = async observation => {
    observation.observe(await pendingAge(db))
  }
  gauge.addCallback(callback)
  return () => gauge.removeCallback(callback)
}

import { context, propagation, trace } from '@opentelemetry/api'
import type { Span } from '@opentelemetry/api'
import { NodeSDK } from '@opentelemetry/sdk-node'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

export function startTelemetry() {
  const sdk = new NodeSDK({
    serviceName: 'dobra',
    traceExporter: new OTLPTraceExporter(),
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

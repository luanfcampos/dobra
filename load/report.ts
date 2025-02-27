import assert from 'node:assert/strict'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { z } from 'zod'

const point = z.object({
  metric: z.string(),
  data: z.object({
    time: z.iso.datetime({ offset: true }),
    value: z.number().nonnegative(),
    tags: z.record(z.string(), z.string()),
  }),
})

function phase() {
  return {
    start: 0, seconds: 0, rate: 0, started: 0, completed: 0, iterations: 0, dropped: 0,
    failed: new Map<string, number>(),
    http201: new Array<number>(),
    latency: new Array<number>(),
    successfulLatency: new Array<number>(),
  }
}

function percentiles(values: number[]) {
  if (!values.length) return null
  values.sort((a, b) => a - b)
  function at(q: number) {
    const index = (values.length - 1) * q
    const low = values[Math.floor(index)]
    const high = values[Math.ceil(index)]
    assert(low !== undefined && high !== undefined)
    return low + (high - low) * (index - Math.floor(index))
  }
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99) }
}

function summarize(p: ReturnType<typeof phase>, trim: number) {
  assert(p.start > 0 && p.started > 0, 'Missing scenario start or iterations')
  const end = p.start + p.seconds * 1000
  const windowSeconds = p.seconds - trim * 2
  const inWindow = p.http201.filter(t => t >= p.start + trim * 1000 && t < end - trim * 1000).length
  const failed = [...p.failed.values()].reduce((sum, n) => sum + n, 0)
  assert.equal(p.completed, p.http201.length, 'HTTP 201 count differs from payments_completed')
  assert.equal(p.completed, p.successfulLatency.length)
  assert.equal(p.latency.length, p.completed + failed)
  assert(p.started >= p.iterations && p.started >= p.latency.length)
  return {
    seconds: p.seconds, rate: p.rate, started: p.started, completed: p.completed,
    late: p.http201.filter(t => t >= end).length,
    failed, reasons: Object.fromEntries(p.failed), dropped: p.dropped,
    interrupted: p.started - Math.min(p.iterations, p.latency.length),
    equivalent: p.completed / p.seconds, windowSeconds, inWindow, effective: inWindow / windowSeconds,
    latency: percentiles(p.latency), successfulLatency: percentiles(p.successfulLatency),
  }
}

export async function analyze(lines: AsyncIterable<string> | Iterable<string>) {
  const phases = { warmup: phase(), steady: phase() }
  let lastResponseMs = 0
  for await (const line of lines) {
    const raw: unknown = JSON.parse(line)
    if (!raw || typeof raw !== 'object' || !('type' in raw) || raw.type !== 'Point') continue
    if (!('metric' in raw) || typeof raw.metric !== 'string' ||
      !/^(payment_|payments_|http_reqs$|dropped_iterations$|iterations$)/.test(raw.metric)) continue
    const { metric, data: { time, value, tags } } = point.parse(raw)
    const name = tags.scenario
    if (name !== 'warmup' && name !== 'steady') continue
    const p = phases[name]
    switch (metric) {
      case 'payment_scenario_start_ms':
        assert.equal(p.start, 0, 'Duplicate scenario marker')
        p.start = value
        p.seconds = z.coerce.number().int().positive().parse(tags.seconds)
        p.rate = z.coerce.number().int().positive().parse(tags.rate)
        break
      case 'payments_started': p.started += value; break
      case 'payments_completed': p.completed += value; break
      case 'payments_failed': {
        const reason = tags.reason ?? 'unknown'
        p.failed.set(reason, (p.failed.get(reason) ?? 0) + value)
        break
      }
      case 'dropped_iterations': p.dropped += value; break
      case 'iterations': p.iterations += value; break
      case 'http_reqs':
        lastResponseMs = Math.max(lastResponseMs, Date.parse(time))
        if (tags.status === '201') p.http201.push(Date.parse(time))
        break
      case 'payment_latency':
        p.latency.push(value)
        if (tags.result === 'success') p.successfulLatency.push(value)
        break
    }
  }
  return {
    lastResponseMs,
    warmup: summarize(phases.warmup, 0),
    steady: summarize(phases.steady, phases.steady.seconds === 180 ? 30 : 0),
  }
}

type Report = Omit<Awaited<ReturnType<typeof analyze>>, 'lastResponseMs'>

export function checkProfile({ warmup, steady }: Report) {
  assert(warmup.seconds === 15 && warmup.rate === 50)
  assert(steady.seconds === 60 ? steady.rate === 200 :
    steady.seconds === 180 && (steady.rate === 200 || steady.rate === 210))
  for (const p of [warmup, steady]) {
    assert.equal(p.failed + p.interrupted + p.dropped, 0, 'Lost requests or iterations')
    assert(p.completed >= p.rate * p.seconds, 'Incomplete workload')
  }
  assert(steady.latency && steady.latency.p95 < 150, 'p95 must be below 150 ms')
  if (steady.seconds === 180) assert(steady.inWindow >= 24000, 'Fewer than 24000 central completions')
}

const snapshot = z.object({
  balances: z.literal(0), total: z.literal(0), negative: z.literal(0), pairs: z.literal(0),
  pending: z.literal(0), dead: z.literal(0), missing: z.literal(0),
  transfers: z.int().nonnegative(), deposits: z.literal(64), entries: z.int(),
  events: z.int(), receipts: z.int(), lastPublishedMs: z.int().positive(),
}).refine(s => s.entries === 2 * (s.transfers + s.deposits) &&
  s.events === s.transfers + s.deposits && s.receipts === s.events)

export function checkLedger(report: Report, before: unknown, after: unknown) {
  const start = snapshot.parse(before)
  const end = snapshot.parse(after)
  assert.equal(start.transfers, 0, 'Use a fresh database for each run')
  assert.equal(end.transfers, report.warmup.completed + report.steady.completed,
    'Transfers in PostgreSQL differ from HTTP 201 responses')
  return end.lastPublishedMs
}

if (import.meta.main) {
  const [, , file, flag, before, after] = process.argv
  assert(file && (!flag || (flag === '--check' && before && after)),
    'Usage: report.ts points.ndjson [--check before.json after.json]')
  const { lastResponseMs, ...report } = await analyze(createInterface({ input: createReadStream(file), crlfDelay: Infinity }))
  console.log(JSON.stringify(report))
  if (flag && before && after) {
    const published = checkLedger(report,
      JSON.parse(await readFile(before, 'utf8')), JSON.parse(await readFile(after, 'utf8')))
    console.log(JSON.stringify({ drainMs: Math.max(0, published - lastResponseMs) }))
    checkProfile(report)
  }
}

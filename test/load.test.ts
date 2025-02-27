import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze, checkLedger, checkProfile } from '../load/report.ts'

function samples(seconds: number, offsets: number[]) {
  const lines: string[] = []
  for (const scenario of ['warmup', 'steady']) {
    const start = scenario === 'warmup' ? 1000 : 21000
    const emit = (metric: string, value: number, offset: number, tags = {}) => {
      const time = new Date(start + offset).toISOString()
      lines.push(JSON.stringify({ metric, type: 'Point', data: { time, value, tags: { scenario, ...tags } } }))
    }
    const warm = scenario === 'warmup'
    emit('payment_scenario_start_ms', start, 2, { seconds: warm ? '15' : String(seconds), rate: warm ? '50' : '200' })
    for (const offset of warm ? [12] : offsets) {
      emit('payments_started', 1, offset - 10)
      emit('http_reqs', 1, offset, { status: '201' })
      emit('payment_latency', 10, offset + 1, { result: 'success' })
      emit('payments_completed', 1, offset + 1)
      emit('iterations', 1, offset + 2)
    }
    if (!warm) {
      emit('payments_started', 2, 10)
      emit('payments_failed', 1, 200, { reason: 'network' })
      emit('payment_latency', 190, 200, { result: 'failure' })
      emit('iterations', 1, 201)
      emit('dropped_iterations', 3, 400)
    }
  }
  return lines
}

test('counts HTTP completions in a half-open window and retains late and failed latencies', async () => {
  const report = await analyze(samples(60, [59999, 60000]))
  const p = report.steady
  assert.equal(p.equivalent, 2 / 60)
  assert.equal(p.effective, 1 / 60)
  assert.equal(p.late, 1)
  assert.equal(p.interrupted, 1)
  assert.equal(p.dropped, 3)
  assert.deepEqual(p.reasons, { network: 1 })
  assert.equal(p.successfulLatency?.p95, 10)
  assert(p.latency && Math.abs(p.latency.p95 - 172) < 1e-9)
  assert.throws(() => checkProfile(report))
})

test('counts exactly the central 120 seconds and rejects incomplete evidence', async () => {
  const lines = samples(180, [29999, 30000, 149999, 150000, 180001])
  const { steady } = await analyze(lines)
  assert.equal(steady.inWindow, 2)
  assert.equal(steady.effective, 2 / 120)
  assert.equal(steady.completed, 5)
  assert.equal(steady.late, 1)
  await assert.rejects(analyze(lines.filter(line => !line.includes('http_reqs'))))
  await assert.rejects(analyze([]))
})

test('checks the full database delta including warmup and late responses', async () => {
  const report = await analyze(samples(60, [59999, 60000]))
  const before = { deposits: 64, transfers: 0, entries: 128, events: 64, receipts: 64, missing: 0,
    pending: 0, dead: 0, balances: 0, total: 0, negative: 0, pairs: 0, lastPublishedMs: 1 }
  const after = { ...before, transfers: 3, entries: 134, events: 67, receipts: 67, lastPublishedMs: 81500 }
  assert.equal(checkLedger(report, before, after) - report.lastResponseMs, 500)
  assert.throws(() => checkLedger(report, before, before))
  assert.throws(() => checkLedger(report, after, after))
  for (const change of [{ entries: 132 }, { events: 66 }, { missing: 1 }, { dead: 1 }, { pending: 1 }]) {
    assert.throws(() => checkLedger(report, before, { ...after, ...change }))
  }
})

test('requires at least 24000 completions with p95 strictly below 150 ms and no losses', async () => {
  const { steady } = await analyze(samples(180, [30000]))
  const clean = { ...steady, interrupted: 0, dropped: 0, failed: 0, completed: 36000, inWindow: 24000,
    latency: { p50: 10, p95: 149.99, p99: 170 } }
  const warmup = { ...clean, seconds: 15, rate: 50, completed: 750 }
  checkProfile({ warmup, steady: clean })
  for (const change of [{ inWindow: 23999 }, { interrupted: 1 }, { dropped: 1 }, { failed: 1 },
    { latency: { ...clean.latency, p95: 150 } }]) {
    assert.throws(() => checkProfile({ warmup, steady: { ...clean, ...change } }))
  }
})

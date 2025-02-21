import http from 'k6/http'
import { Counter, Trend } from 'k6/metrics'
import exec from 'k6/execution'

const fixture = JSON.parse(open('../.env.load-fixtures'))
const success = new Counter('payments_completed')
const failure = new Counter('payments_failed')
const latency = new Trend('payment_latency', true)
const stable = Number(__ENV.STABLE_SECONDS || '60')
const warm = Number(__ENV.WARM_SECONDS || '15')
const rate = Number(__ENV.RATE || '200')
const run = __ENV.RUN_ID
if (!run) throw new Error('RUN_ID is required')
export const options = {
  scenarios: {
    warmup: { executor: 'constant-arrival-rate', rate: Math.min(50, rate), timeUnit: '1s',
      duration: warm + 's', preAllocatedVUs: 30, maxVUs: 150, gracefulStop: '5s' },
    steady: { executor: 'constant-arrival-rate', rate, timeUnit: '1s', startTime: (warm + 5) + 's',
      duration: stable + 's', preAllocatedVUs: 100, maxVUs: 300, gracefulStop: '10s' },
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
  discardResponseBodies: false,
  thresholds: { 'payment_latency{phase:steady}': ['p(95)<150'] },
}
export default function () {
  const phase = exec.scenario.name
  const index = exec.scenario.iterationInTest
  const pair = index % 32
  const direction = Math.floor(index / 32) % 2
  const from = fixture.accounts[pair * 2 + direction]
  const to = fixture.accounts[pair * 2 + 1 - direction]
  const response = http.post('http://127.0.0.1:3000/v1/transfers', JSON.stringify({
    fromAccountId: from.id, toKey: to.key, amountCents: 1,
  }), { headers: { Authorization: 'Bearer ' + fixture.token, 'Content-Type': 'application/json',
    'Idempotency-Key': run + '-' + phase + '-' + index }, tags: { phase }, timeout: '5s' })
  latency.add(response.timings.duration, { phase })
  if (response.status === 201) success.add(1, { phase })
  else {
    let reason = 'network'
    if (response.status) {
      try { reason = String(response.json('type') || response.status) } catch { reason = String(response.status) }
    }
    failure.add(1, { phase, reason })
  }
}

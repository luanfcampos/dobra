import assert from 'node:assert/strict'
import test from 'node:test'
import { mapProblem } from '../../web/src/lib/errors.ts'

test('maps known problem types to Portuguese messages', async t => {
  const cases = [
    { type: 'urn:dobra:problem:insufficient-funds', expect: 'Saldo insuficiente.' },
    { type: 'urn:dobra:problem:daily-limit-exceeded', expect: 'Limite diário excedido.' },
    { type: 'urn:dobra:problem:key-not-found', expect: 'Chave não encontrada.' },
    { type: 'urn:dobra:problem:same-account', expect: 'Não é possível transferir para a própria conta.' },
    { type: 'urn:dobra:problem:account-blocked', expect: 'Conta bloqueada.' },
    { type: 'urn:dobra:problem:invalid-input', expect: 'Entrada inválida.' },
    { type: 'urn:dobra:problem:account-not-found', expect: 'Conta não disponível.' },
    { type: 'urn:dobra:problem:transfer-not-found', expect: 'Transferência não disponível.' },
    { type: 'urn:dobra:problem:refund-expired', expect: 'Prazo para devolução expirado.' },
    { type: 'urn:dobra:problem:already-refunded', expect: 'Transferência já devolvida.' },
    { type: 'urn:dobra:problem:refund-exceeds-remaining', expect: 'Valor excede o restante devolvível.' },
    { type: 'urn:dobra:problem:not-refundable', expect: 'Esta operação não pode ser devolvida.' },
    { type: 'urn:dobra:problem:key-already-registered', expect: 'Chave já cadastrada.' },
    { type: 'urn:dobra:problem:operation-busy', expect: 'Operação em andamento. Tente novamente.' },
    { type: 'urn:dobra:problem:internal-error', expect: 'Erro interno.' },
    { type: 'urn:dobra:problem:idempotency-key-reused', expect: 'Chave de idempotência reutilizada. Verifique o extrato.' },
    { type: 'urn:dobra:problem:unauthorized', expect: 'Sessão expirada. Entre novamente.' },
    { type: 'urn:dobra:problem:forbidden', expect: 'Escopo insuficiente.' },
  ]

  for (const c of cases) {
    const result = mapProblem({ type: c.type, title: '', status: 400, detail: '', instance: '' })
    assert.equal(result.message, c.expect, `type ${c.type}`)
  }
})

test('maps http-400 to generic message', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:http-400', title: '', status: 400, detail: '', instance: '' })
  assert.equal(result.message, 'Entrada inválida.')
})

test('maps 429 with Retry-After', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:http-429', title: '', status: 429, detail: '', instance: '' }, { retryAfter: 60 })
  assert.match(result.message, /Limite de requisições excedido\. Tente novamente em \d+ segundo\(s\)\./)
})

test('maps 429 without Retry-After', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:http-429', title: '', status: 429, detail: '', instance: '' })
  assert.match(result.message, /Limite de requisições excedido\./)
})

test('maps unknown problem type with status', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:unknown-reason', title: '', status: 500, detail: '', instance: '' })
  assert.equal(result.message, 'Erro inesperado (500).')
})

test('maps non-JSON response', async t => {
  const result = mapProblem(null, { isNonJson: true, status: 500 })
  assert.match(result.message, /Erro inesperado \(500\)/)
})

test('maps network error', async t => {
  const result = mapProblem(null, { isNetworkError: true })
  assert.match(result.message, /Sem conexão\./)
})

test('includes action for field-level errors', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:insufficient-funds', title: '', status: 400, detail: '', instance: '' })
  assert.equal(result.action, 'field')
})

test('includes action for retryable errors', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:operation-busy', title: '', status: 500, detail: '', instance: '' })
  assert.equal(result.action, 'retry')
})

test('includes action for redirect to login', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:unauthorized', title: '', status: 401, detail: '', instance: '' })
  assert.equal(result.action, 'login')
})

test('includes action for check statement', async t => {
  const result = mapProblem({ type: 'urn:dobra:problem:idempotency-key-reused', title: '', status: 422, detail: '', instance: '' })
  assert.equal(result.action, 'statement')
})
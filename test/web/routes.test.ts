import assert from 'node:assert/strict'
import test from 'node:test'
import { parseRoute, routeToHash } from '../../web/src/lib/routes.ts'

test('parses hash routes written as #/name', () => {
  assert.equal(parseRoute('#/login'), 'login')
  assert.equal(parseRoute('#/home'), 'home')
  assert.equal(parseRoute('#/accounts'), 'accounts')
  assert.equal(parseRoute('#/statement'), 'statement')
  assert.equal(parseRoute('#/transfer'), 'transfer')
  assert.equal(parseRoute('#/test-deposit'), 'test-deposit')
  assert.equal(parseRoute('#/refund/abc-123'), 'refund')
  assert.equal(routeToHash('home'), '#/home')
})

test('in-page anchors and unknown hashes are not login', () => {
  assert.equal(parseRoute('#inicio'), null)
  assert.equal(parseRoute('#conteudo'), null)
  assert.equal(parseRoute('#home'), null)
  assert.equal(parseRoute(''), null)
  assert.equal(parseRoute('#/unknown'), null)
})

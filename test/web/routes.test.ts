import assert from 'node:assert/strict'
import test from 'node:test'
import { parseRefundId, parseRoute, routeToHash } from '../../web/src/lib/routes.ts'

test('parses hash routes written as #/name', () => {
  assert.equal(parseRoute('#/login'), 'login')
  assert.equal(parseRoute('#/home'), 'home')
  assert.equal(parseRoute('#/accounts'), 'accounts')
  assert.equal(parseRoute('#/statement'), 'statement')
  assert.equal(parseRoute('#/transfer'), 'transfer')
  assert.equal(parseRoute('#/test-deposit'), 'test-deposit')
  assert.equal(parseRoute('#/refund/abc-123'), 'refund')
  assert.equal(parseRoute('#/refund'), null)
  assert.equal(parseRoute('#/refund/abc-123/extra'), null)
  assert.equal(parseRoute('#/refund/%E0%A4%A'), null)
  assert.equal(routeToHash('home'), '#/home')
})

test('preserves the transfer id in refund hashes', () => {
  assert.equal(parseRefundId('#/refund/abc-123'), 'abc-123')
  assert.equal(parseRefundId('#/refund/abc%20123'), 'abc 123')
  assert.equal(parseRefundId('#/refund'), null)
  assert.equal(parseRefundId('#/home'), null)
  assert.equal(parseRefundId('#/refund/a/b'), null)
  assert.equal(parseRefundId('#/refund/%E0%A4%A'), null)
  assert.equal(routeToHash('refund', 'abc-123'), '#/refund/abc-123')
  assert.equal(routeToHash('refund', 'abc 123'), '#/refund/abc%20123')
})

test('in-page anchors and unknown hashes are not login', () => {
  assert.equal(parseRoute('#inicio'), null)
  assert.equal(parseRoute('#conteudo'), null)
  assert.equal(parseRoute('#home'), null)
  assert.equal(parseRoute(''), null)
  assert.equal(parseRoute('#/unknown'), null)
})

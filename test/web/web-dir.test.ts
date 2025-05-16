import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as webModule from '../../src/web.ts'

test('resolves web/dist relative to the source file', () => {
  const resolveWebDir = (webModule as { resolveWebDir?: (moduleUrl: string) => string }).resolveWebDir
  assert.equal(typeof resolveWebDir, 'function')
  const mainUrl = pathToFileURL(join(process.cwd(), 'src', 'main.ts')).href
  assert.equal(resolveWebDir!(mainUrl), join(process.cwd(), 'web', 'dist'))
})

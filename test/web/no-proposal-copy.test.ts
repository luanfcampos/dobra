import assert from 'node:assert/strict'
import test from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

test('interface copy does not mention a proposta', () => {
  const webDir = fileURLToPath(new URL('../../web/src/', import.meta.url))
  const files = readdirSync(webDir, { recursive: true, encoding: 'utf8' })
    .filter(file => /\.(ts|tsx|css)$/.test(file))
  const hits: string[] = []
  for (const file of files) {
    const content = readFileSync(join(webDir, file), 'utf8')
    if (/proposta/i.test(content)) hits.push(file)
  }
  assert.deepEqual(hits, [])
})

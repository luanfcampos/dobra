import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'

const base = 'http://127.0.0.1:3000'
async function post(path: string, body: object, token?: string, key?: string) {
  const response = await fetch(base + '/v1/' + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }),
      ...(key && { 'idempotency-key': key }) },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(path + ' returned ' + response.status)
  return response.json()
}
async function login(scopes: string[]) {
  const credentials = JSON.parse(execFileSync('docker', ['compose', 'run', '--rm', '--no-deps', '-T',
    'migrate', 'node', '--experimental-strip-types', 'scripts/create-client.ts', 'Load', ...scopes],
    { encoding: 'utf8' }))
  return (await post('auth/token', credentials)).access_token as string
}
if (!process.env.COMPOSE_PROJECT_NAME?.startsWith('dobraload')) throw new Error('Use a dedicated load project')
const customer = await login(['accounts:write', 'transfers:write'])
const admin = await login(['admin'])
const accounts = []
for (let i = 0; i < 64; i++) {
  const { id } = await post('accounts', {}, customer)
  const { key } = await post('accounts/' + id + '/keys', { type: 'RANDOM' }, customer)
  await post('deposits', { accountId: id, amountCents: 100000 }, admin, randomUUID())
  accounts.push({ id, key })
}
writeFileSync('.env.load-fixtures', JSON.stringify({ token: customer, accounts }), { mode: 0o600, flag: 'wx' })
console.log('Prepared 32 account pairs')

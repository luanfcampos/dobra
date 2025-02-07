import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { randomBytes } from 'node:crypto'
import { LocalPostgres, password } from './postgres.ts'
import { provision, roleUrl } from '../scripts/provision.ts'
import { createApp } from '../src/app.ts'
import { connect } from '../src/db.ts'
import { createClient } from '../src/modules/auth/clients.ts'
import type { Scope } from '../src/modules/auth/clients.ts'

export async function fixture(t: TestContext, poolSize = 10) {
  const container = await new LocalPostgres().withPassword(password()).start()
  const admin = container.getConnectionUri()
  const migration = password()
  const runtime = password()
  const owner = connect(roleUrl(admin, 'migrator', migration))
  const db = connect(roleUrl(admin, 'app', runtime), poolSize)
  const key = randomBytes(32)
  const webhookKey = randomBytes(32)
  const app = createApp({ db, key, webhookKey, resolve: async () => ["8.8.8.8"] })
  t.after(async () => {
    await app.close()
    await Promise.all([owner.destroy(), db.destroy()])
    await container.stop()
  })
  await provision(admin, migration, runtime)
  await app.ready()
  const issue = (payload: { client_id: string, client_secret: string }) =>
    app.inject({ method: 'POST', url: '/v1/auth/token', payload })
  async function login(...scopes: Scope[]) {
    const credentials = await createClient(owner, 'Demo', scopes)
    const response = await issue(credentials)
    assert.equal(response.statusCode, 200)
    return { authorization: 'Bearer ' + response.json().access_token }
  }
  return { app, webhookKey, owner, db, key, issue, login, databaseUrl: roleUrl(admin, 'app', runtime) }
}

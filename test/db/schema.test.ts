import { createClient, hashSecret } from '../../src/modules/auth/clients.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalPostgres, password } from '../postgres.ts'
import pg from 'pg'
import { runner } from 'node-pg-migrate'
import { provision, roleUrl } from '../../scripts/provision.ts'
import { checkDatabase, connect, parseInt8 } from '../../src/db.ts'

test('checks both safe integer limits', () => {
  assert.equal(parseInt8('9007199254740991'), Number.MAX_SAFE_INTEGER)
  assert.equal(parseInt8('-9007199254740991'), Number.MIN_SAFE_INTEGER)
  assert.throws(() => parseInt8('9007199254740992'), RangeError)
  assert.throws(() => parseInt8('-9007199254740992'), RangeError)
})

test('applies the lookup indexes to a database migrated through the previous step', async t => {
  const container = await new LocalPostgres().withPassword(password()).start()
  const admin = container.getConnectionUri()
  const migrationPassword = password()
  const appPassword = password()
  const client = new pg.Client({ connectionString: admin })
  t.after(async () => { await client.end(); await container.stop() })
  await client.connect()
  await client.query('BEGIN')
  for (const [role, secret] of [['migrator', migrationPassword], ['app', appPassword]] as const) {
    await client.query(`CREATE ROLE ${role} LOGIN PASSWORD ${pg.escapeLiteral(secret)}`)
  }
  await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
  await client.query('GRANT CREATE, USAGE ON SCHEMA public TO migrator')
  await client.query('COMMIT')
  const options = {
    databaseUrl: roleUrl(admin, 'migrator', migrationPassword),
    migrationsTable: 'migrations', dir: 'migrations', direction: 'up' as const,
  }
  const previous = await runner({ ...options, timestamp: true, count: 1741797383000 })
  assert.equal(previous.length, 8)
  const applied = await runner(options)
  assert.equal(applied.length, 1)
  const names = (await client.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).rows
    .map((row: { indexname: string }) => row.indexname)
  for (const name of ['accounts_client', 'pix_keys_account']) assert.ok(names.includes(name), name)
})

test('migrates an empty PostgreSQL database', async t => {
  const container = await new LocalPostgres().withPassword(password()).start()
  const admin = container.getConnectionUri()
  const migrationPassword = password()
  const appPassword = password()
  const url = roleUrl(admin, 'app', appPassword)
  const app = new pg.Client({ connectionString: url })
  const owner = new pg.Client({ connectionString: roleUrl(admin, 'migrator', migrationPassword) })
  const db = connect(url)
  t.after(async () => {
    await Promise.allSettled([db.destroy(), app.end(), owner.end()])
    await container.stop()
  })

  assert.equal((await provision(admin, migrationPassword, appPassword)).length, 9)
  assert.equal((await provision(admin, migrationPassword, appPassword)).length, 0)
  await Promise.all([app.connect(), owner.connect()])
  await checkDatabase(db)
  const indexes = (await owner.query("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")).rows
    .map((row: { indexname: string }) => row.indexname)
  for (const name of ['accounts_client', 'pix_keys_account']) assert.ok(indexes.includes(name), name)
  const [system] = (await app.query('SELECT * FROM accounts')).rows
  assert.equal(system.kind, 'SYSTEM')
  assert.equal(system.balance_cents, 0)

  await t.test('keeps a single system account and parses bigint results', async () => {
    await assert.rejects(owner.query("INSERT INTO accounts(kind) VALUES ('SYSTEM')"), { code: '23505' })
    assert.equal((await app.query('SELECT count(*) FROM accounts')).rows[0].count, 1)
    await assert.rejects(app.query('SELECT 9007199254740992::bigint'), RangeError)
  })

  const writer = connect(roleUrl(admin, "migrator", migrationPassword))
  const credentials = await createClient(writer, "Demo", ["accounts:read"]).finally(() => writer.destroy())
  const client = (await owner.query("SELECT * FROM clients WHERE id=$1", [credentials.client_id])).rows[0]
  assert.equal(Buffer.from(credentials.client_secret, "base64url").length, 32)
  assert.deepEqual(client.secret_hash, hashSecret(credentials.client_secret))
  assert.deepEqual(client.scopes, ["accounts:read"])
  const customer = (await app.query('INSERT INTO accounts(client_id) VALUES ($1) RETURNING *', [client.id])).rows[0]
  const ids = [system.id, customer.id]
  const movement = `INSERT INTO transfers(type, debit_account_id, credit_account_id, amount_cents)
    VALUES ('DEPOSIT', $1, $2, 10) RETURNING id`
  const entry = `INSERT INTO ledger_entries(transfer_id, account_id, direction, amount_cents, balance_after_cents)
    VALUES ($1, $2, $3, $4, $5)`

  await t.test('enforces customer and movement constraints', async () => {
    assert.equal(customer.balance_cents, 0)
    assert.equal(customer.daily_limit_cents, 100000)
    await assert.rejects(app.query('UPDATE accounts SET balance_cents=-1 WHERE id=$1', [customer.id]), { code: '23514' })
    await assert.rejects(app.query(movement, [customer.id, customer.id]), { code: '23514' })
    await assert.rejects(app.query(movement.replace('10)', '0)'), ids), { code: '23514' })
    await assert.rejects(app.query(movement.replace('DEPOSIT', 'REFUND'), ids), { code: '23514' })
  })

  await t.test('rolls back missing or inconsistent entries at commit', async () => {
    for (const credit of [null, [system.id, 10], [customer.id, 9]]) {
      await app.query('BEGIN')
      const { id } = (await app.query(movement, ids)).rows[0]
      await app.query(entry, [id, system.id, 'D', 10, -10])
      if (credit) await app.query(entry, [id, credit[0], 'C', credit[1], 10])
      await assert.rejects(app.query('COMMIT'), { code: '23514' })
      assert.equal((await app.query('SELECT * FROM transfers')).rowCount, 0)
      assert.equal((await app.query('SELECT * FROM ledger_entries')).rowCount, 0)
    }
  })

  await t.test('rejects isolated balance mutations and unposted ledger entries', async () => {
    await assert.rejects(app.query('UPDATE accounts SET balance_cents=1 WHERE id=$1', [customer.id]), { code: '23514' })
    await app.query('BEGIN')
    const { id } = (await app.query(movement, ids)).rows[0]
    await app.query(entry, [id, system.id, 'D', 10, -10])
    await app.query(entry, [id, customer.id, 'C', 10, 10])
    await assert.rejects(app.query('COMMIT'), { code: '23514' })
    assert.equal((await app.query('SELECT * FROM transfers')).rowCount, 0)
    assert.equal((await app.query('SELECT balance_cents FROM accounts WHERE id=$1', [customer.id])).rows[0].balance_cents, 0)
  })

  await t.test('rejects an incorrect intermediate balance even with correct final amounts', async () => {
    await app.query('BEGIN')
    const { id: first } = (await app.query(movement, ids)).rows[0]
    const { id: second } = (await app.query(movement, ids)).rows[0]
    await app.query('UPDATE accounts SET balance_cents=CASE WHEN id=$1 THEN -20 ELSE 20 END', [system.id])
    await app.query(entry, [first, system.id, 'D', 10, -9])
    await app.query(entry, [first, customer.id, 'C', 10, 10])
    await app.query(entry, [second, system.id, 'D', 10, -20])
    await app.query(entry, [second, customer.id, 'C', 10, 20])
    await assert.rejects(app.query('COMMIT'), { code: '23514' })
    assert.equal((await app.query('SELECT * FROM transfers')).rowCount, 0)
  })

  await t.test('accepts a matching pair and prevents mutations by app', async () => {
    await app.query('BEGIN')
    const { id } = (await app.query(movement, ids)).rows[0]
    await app.query('UPDATE accounts SET balance_cents = CASE WHEN id=$1 THEN -10 ELSE 10 END', [system.id])
    await app.query(entry, [id, system.id, 'D', 10, -10])
    await app.query(entry, [id, customer.id, 'C', 10, 10])
    await app.query('COMMIT')
    assert.equal((await app.query('SELECT sum(balance_cents)::bigint AS total FROM accounts')).rows[0].total, 0)
    await assert.rejects(app.query(entry, [id, customer.id, 'C', 10, 10]), { code: '23505' })
    for (const table of ['transfers', 'ledger_entries']) {
      for (const query of [`UPDATE ${table} SET amount_cents=1`, `DELETE FROM ${table}`, `TRUNCATE ${table}`]) {
        await assert.rejects(app.query(query), { code: '42501' })
      }
    }
  })
})

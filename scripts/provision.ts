import pg from 'pg'
import { runner } from 'node-pg-migrate'

export function roleUrl(base: string, user: string, password: string) {
  const url = new URL(base)
  url.username = user
  url.password = password
  return url.href
}

export async function provision(adminUrl: string, migrationPassword: string, appPassword: string) {
  const admin = new pg.Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query('BEGIN')
    for (const [role, password] of [['migrator', migrationPassword], ['app', appPassword]] as const) {
      const existing = await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role])
      if (!existing.rowCount) {
        await admin.query(`CREATE ROLE ${role} LOGIN PASSWORD ${pg.escapeLiteral(password)}`)
      }
    }
    await admin.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC')
    await admin.query('GRANT CREATE, USAGE ON SCHEMA public TO migrator')
    await admin.query('COMMIT')
  } finally {
    await admin.end()
  }
  return runner({
    databaseUrl: roleUrl(adminUrl, 'migrator', migrationPassword),
    migrationsTable: 'migrations',
    dir: 'migrations',
    direction: 'up',
  })
}

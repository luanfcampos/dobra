import { connect } from '../src/db.ts'
import { createClient } from '../src/modules/auth/clients.ts'
import { roleUrl } from './provision.ts'

const { ADMIN_URL, MIGRATION_PASSWORD } = process.env
const [name, ...scopes] = process.argv.slice(2)
if (!ADMIN_URL || !MIGRATION_PASSWORD || !name) throw new Error('Missing database configuration or name')
const db = connect(roleUrl(ADMIN_URL, 'migrator', MIGRATION_PASSWORD))
try {
  console.log(JSON.stringify(await createClient(db, name, scopes)))
} finally {
  await db.destroy()
}

import { logger } from './infra/logger.ts'
import type { Generated } from 'kysely'
import pg from 'pg'
import { Kysely, PostgresDialect } from 'kysely'

export function parseInt8(value: string) {
  const result = Number(value)
  if (!Number.isSafeInteger(result)) throw new RangeError('Unsafe bigint')
  return result
}

pg.types.setTypeParser(pg.types.builtins.INT8, parseInt8)

interface Tables {
  pix_keys: { key: string, type: "EMAIL" | "PHONE" | "RANDOM", account_id: string }
  clients: { id: Generated<string>, name: string, scopes: string[], secret_hash: Buffer }
  accounts: {
    id: Generated<string>
    client_id: string | null
    kind: Generated<'SYSTEM' | 'CUSTOMER'>
    balance_cents: Generated<number>
    daily_limit_cents: Generated<number>
    status: Generated<'ACTIVE' | 'BLOCKED'>
  }
}
export type Database = Kysely<Tables>

export function connect(connectionString: string, max = 10) {
  const pool = new pg.Pool({ connectionString, max })
  pool.on("error", () => logger.error("Idle database connection interrupted"))
  return new Kysely<Tables>({
    dialect: new PostgresDialect({ pool }),
  })
}

export async function checkDatabase(db: ReturnType<typeof connect>) {
  await db.selectFrom('accounts').select('kind').where('kind', '=', 'SYSTEM')
    .executeTakeFirstOrThrow()
}

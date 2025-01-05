import pg from 'pg'
import { Kysely, PostgresDialect } from 'kysely'

export function parseInt8(value: string) {
  const result = Number(value)
  if (!Number.isSafeInteger(result)) throw new RangeError('Unsafe bigint')
  return result
}

pg.types.setTypeParser(pg.types.builtins.INT8, parseInt8)

export function connect(connectionString: string) {
  const pool = new pg.Pool({ connectionString })
  return new Kysely<{ accounts: { kind: 'SYSTEM' | 'CUSTOMER' } }>({
    dialect: new PostgresDialect({ pool }),
  })
}

export async function checkDatabase(db: ReturnType<typeof connect>) {
  await db.selectFrom('accounts').select('kind').where('kind', '=', 'SYSTEM')
    .executeTakeFirstOrThrow()
}

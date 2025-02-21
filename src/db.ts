import { logger } from './infra/logger.ts'
import type { ColumnType, Generated, GeneratedAlways, Selectable } from 'kysely'
import pg from 'pg'
import { Kysely, PostgresDialect } from 'kysely'

export function parseInt8(value: string) {
  const result = Number(value)
  if (!Number.isSafeInteger(result)) throw new RangeError('Unsafe bigint')
  return result
}

pg.types.setTypeParser(pg.types.builtins.INT8, parseInt8)

export type MovementType = 'DEPOSIT' | 'TRANSFER' | 'REFUND'
export type DeliveryStatus = 'PENDING' | 'DELIVERED' | 'DEAD'
type Json = ColumnType<unknown, string, string>

export interface Tables {
  transfers: {
    id: Generated<string>
    type: MovementType
    debit_account_id: string
    credit_account_id: string
    amount_cents: number
    original_id: Generated<string | null>
    description: Generated<string | null>
    created_at: Generated<Date>
  }
  ledger_entries: {
    id: GeneratedAlways<number>
    transfer_id: string
    account_id: string
    direction: 'D' | 'C'
    amount_cents: number
    balance_after_cents: number
    created_at: Generated<Date>
  }
  idempotency_keys: {
    client_id: string
    key: string
    request_hash: Buffer
    response_status: Generated<number | null>
    response_body: ColumnType<unknown, string | null | undefined, string | null>
    created_at: Generated<Date>
  }
  outbox_events: {
    id: Generated<string>
    type: string
    payload: Json
    traceparent: Generated<string | null>
    created_at: Generated<Date>
    routed_at: Generated<Date | null>
    published_at: Generated<Date | null>
  }
  webhook_endpoints: {
    id: Generated<string>
    client_id: string
    url: string
    secret_encrypted: Buffer
    active: Generated<boolean>
    created_at: Generated<Date>
  }
  webhook_deliveries: {
    event_id: string
    endpoint_id: string
    status: Generated<DeliveryStatus>
    attempts: Generated<number>
    last_status_code: Generated<number | null>
    next_attempt_at: Generated<Date>
    lease_until: Generated<Date | null>
    dispatch_pending: Generated<boolean>
  }
  pix_keys: { key: string, type: 'EMAIL' | 'PHONE' | 'RANDOM', account_id: string, created_at: Generated<Date> }
  clients: { id: Generated<string>, name: string, scopes: Generated<string[]>, secret_hash: Buffer }
  accounts: {
    id: Generated<string>
    client_id: string | null
    kind: Generated<'SYSTEM' | 'CUSTOMER'>
    balance_cents: Generated<number>
    daily_limit_cents: Generated<number>
    status: Generated<'ACTIVE' | 'BLOCKED'>
    created_at: Generated<Date>
  }
}
export type Database = Kysely<Tables>
export type AccountRow = Selectable<Tables['accounts']>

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

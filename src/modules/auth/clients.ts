import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Database } from '../../db.ts'

export const scopeSchema = z.enum(['admin', 'accounts:write', 'accounts:read', 'transfers:write', 'transfers:read', 'webhooks:write'])
export type Scope = z.infer<typeof scopeSchema>

export function hashSecret(secret: string) {
  return createHash('sha256').update(secret).digest()
}

export async function createClient(db: Database, name: string, scopes: string[]) {
  const secret = randomBytes(32).toString('base64url')
  const { id } = await db.insertInto('clients').values({
    name: z.string().trim().min(1).parse(name),
    scopes: scopeSchema.array().parse(scopes),
    secret_hash: hashSecret(secret),
  }).returning('id').executeTakeFirstOrThrow()
  return { client_id: id, client_secret: secret }
}

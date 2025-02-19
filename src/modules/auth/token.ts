import { contract } from '../../contract.ts'
import { timingSafeEqual } from 'node:crypto'
import { SignJWT, jwtVerify } from 'jose'
import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Database } from '../../db.ts'
import { Problem } from '../../errors.ts'
import { hashSecret, scopeSchema } from './clients.ts'
import type { Scope } from './clients.ts'

const credentials = z.object({ client_id: z.string().uuid(), client_secret: z.string().min(1).max(256) }).strict()
const claims = z.object({ sub: z.string().uuid(), scopes: scopeSchema.array() })
const issuer = 'dobra'
const audience = 'dobra-api'
const unauthorized = () => new Problem(401, 'unauthorized', 'Credenciais inválidas ou ausentes.')

export function registerAuth(app: FastifyInstance, db: Database, key: Uint8Array) {
  app.post('/v1/auth/token', {
    schema: contract({
      summary: 'Emitir token válido por 15 minutos', body: credentials,
      output: z.object({ access_token: z.string(), token_type: z.literal('Bearer'), expires_in: z.literal(900) }),
    }),
    config: { rateLimit: { max: 10, timeWindow: 60000 } },
    onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store') },
  }, async request => {
    const parsed = credentials.parse(request.body)
    const client = await db.selectFrom('clients').select(['id', 'secret_hash', 'scopes'])
      .where('id', '=', parsed.client_id).executeTakeFirst()
    const stored = client?.secret_hash
    const validHash = stored?.length === 32
    const matches = timingSafeEqual(hashSecret(parsed.client_secret), validHash ? stored : Buffer.alloc(32))
    if (!client || !validHash || !matches) throw unauthorized()
    const token = await new SignJWT({ scopes: client.scopes })
      .setProtectedHeader({ alg: 'HS256' }).setSubject(client.id)
      .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime('15m').sign(key)
    return { access_token: token, token_type: 'Bearer', expires_in: 900 }
  })

  return async (request: FastifyRequest, scope: Scope) => {
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!token) throw unauthorized()
    const verified = await jwtVerify(token, key, {
      algorithms: ['HS256'], issuer, audience, requiredClaims: ['exp', 'iat'], maxTokenAge: '15m',
    }).catch(() => { throw unauthorized() })
    const client = claims.safeParse(verified.payload)
    if (!client.success) throw unauthorized()
    if (!client.data.scopes.includes(scope)) throw new Problem(403, 'forbidden', 'Escopo insuficiente.')
    return client.data.sub
  }
}

export type Authorize = ReturnType<typeof registerAuth>

import type { FastifySchema } from 'fastify'
import { jsonSchemaTransform } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { Scope } from './modules/auth/clients.ts'

export const pathId = z.object({ id: z.string().uuid().toLowerCase() })
export const idempotencyKey = z.string().min(1).max(255)
export const accountOutput = z.object({
  id: z.string().uuid(), status: z.enum(['ACTIVE', 'BLOCKED']),
  balanceCents: z.number().int(), dailyLimitCents: z.number().int(),
})
export const receiptOutput = z.object({
  id: z.string().uuid(), type: z.enum(['DEPOSIT', 'TRANSFER', 'REFUND']),
  amountCents: z.number().int().safe().positive(), createdAt: z.coerce.date(),
})
export const statementOutput = z.object({
  items: z.array(z.object({
    id: z.number().int(), transferId: z.string().uuid(), direction: z.enum(['D', 'C']),
    amountCents: z.number().int(), balanceAfterCents: z.number().int(), createdAt: z.coerce.date(),
    type: z.enum(['DEPOSIT', 'TRANSFER', 'REFUND']),
    description: z.string().nullable(),
    originalId: z.string().uuid().nullable(),
    refundableCents: z.number().int().nullable(),
  })),
  nextCursor: z.string().nullable(),
})

interface Operation {
  summary: string
  scope?: Scope
  params?: typeof pathId
  body?: z.ZodTypeAny
  querystring?: z.ZodTypeAny
  example?: object
  movement?: boolean
  output: z.ZodTypeAny
  status?: 201
  errors?: number[]
}

// Request schemas run in the handlers after authorization. Fastify validates outgoing JSON.
export function contract(operation: Operation) {
  return {
    summary: operation.summary,
    response: { [operation.status ?? 200]: operation.output },
    operation,
  }
}

const problem = {
  type: 'object',
  required: ['type', 'title', 'status', 'detail', 'instance'],
  properties: {
    type: { type: 'string', example: 'urn:dobra:problem:invalid-input' },
    title: { type: 'string' }, status: { type: 'integer' },
    detail: { type: 'string' }, instance: { type: 'string' },
  },
}
const descriptions: Record<number, string> = {
  400: 'Entrada inválida', 401: 'Credencial ou token inválido', 403: 'Escopo insuficiente',
  404: 'Recurso indisponível', 409: 'Operação em disputa. Repita com a mesma chave.',
  422: 'Restrição de negócio ou chave reutilizada', 429: 'Limite de requisições excedido',
  500: 'Erro interno',
}

export const describeRoute: typeof jsonSchemaTransform = (document) => {
  const { schema, url } = document
  const { operation, ...base } = schema as FastifySchema & { operation?: Operation }
  if (!operation) return { schema: { hide: true }, url }
  const { body, params, querystring, movement, scope, example } = operation
  const headers = movement ? z.object({ 'Idempotency-Key': idempotencyKey }) : undefined
  const result = jsonSchemaTransform({
    ...document, schema: { ...base, body, params, querystring, headers,
      description: scope ? 'Escopo exigido — ' + scope : 'Credenciais do cliente fictício.',
      security: scope ? [{ bearerAuth: [] }] : [],
    },
  })
  const responses = result.schema.response as Record<string, object>
  if (example) Object.assign(result.schema.body as object, { examples: [example] })
  const errors = [400, 401, 500, ...(scope ? [403] : [429]), ...(operation.errors ?? [])]
  for (const status of errors) {
    responses[status] = {
      description: descriptions[status],
      content: { 'application/problem+json': { schema: problem } },
      ...(status === 429 && { headers: { 'Retry-After': { type: 'integer' } } }),
    }
  }
  if (operation.status === 201 && (movement || operation.output === accountOutput)) {
    Object.assign(responses[201]!, { headers: { Location: { type: 'string' } } })
  }
  return result
}

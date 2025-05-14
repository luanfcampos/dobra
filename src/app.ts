import { validateMoneyTokens } from './modules/transfers/money.ts'
import { context, propagation, trace } from '@opentelemetry/api'
import type { Span } from '@opentelemetry/api'
import { tracer, traceFields } from './infra/telemetry.ts'
import { logger } from './infra/logger.ts'
import type { Logger } from 'pino'
import { registerWebhooks } from './modules/webhooks/register.ts'
import type { Resolve } from './modules/webhooks/destination.ts'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import { serializerCompiler } from 'fastify-type-provider-zod'
import { describeRoute } from './contract.ts'
import { registerTransfers } from './modules/transfers/routes.ts'
import { registerKeys } from './modules/accounts/keys.ts'
import { ZodError } from 'zod'
import { registerAccounts } from './modules/accounts/accounts.ts'
import { Problem } from './errors.ts'
import rateLimit from '@fastify/rate-limit'
import { registerAuth } from './modules/auth/token.ts'
import { checkDatabase } from './db.ts'
import type { Database } from './db.ts'
import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { STATUS_CODES } from 'node:http'
import { registerWeb } from './web.ts'

function problem(status: number, reason: string, detail: string) {
  return {
    type: `urn:dobra:problem:${reason}`,
    title: STATUS_CODES[status] ?? 'Error',
    status,
    detail,
    instance: `urn:uuid:${randomUUID()}`,
  }
}

export function createApp(options?: { db: Database, key: Uint8Array, webhookKey: Buffer, resolve?: Resolve, log?: Logger, ready?: () => boolean, webDir?: string }) {
  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })

  const parseJson = app.getDefaultJsonParser('error', 'error')
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const json = typeof body === 'string' ? body : body.toString('utf8')
    parseJson(request, json, (error, value) => {
      if (error) return done(error)
      try { validateMoneyTokens(json) } catch (reason) { return done(reason as Error) }
      done(null, value)
    })
  })

  const spans = new WeakMap<object, Span>()
  app.addHook('onRequest', (request, _reply, done) => {
    const parent = propagation.extract(context.active(), request.headers)
    const span = tracer.startSpan('http.request', {}, parent)
    spans.set(request, span)
    context.with(trace.setSpan(parent, span), done)
  })
  app.addHook("onResponse", async (request, reply) => {
    (options?.log ?? logger).info({ method: request.method, route: request.routeOptions.url ?? "unknown",
      ...traceFields(spans.get(request)), status: reply.statusCode, duration_ms: reply.elapsedTime }, "HTTP request completed")
    spans.get(request)?.end()
  })

  app.addHook('onRequestAbort', async request => { spans.get(request)?.end() })

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).type('application/problem+json')
      .send(problem(404, 'not-found', 'Recurso não encontrado.')))

  app.setErrorHandler((error, _request, reply) => {
    const status = error && typeof error === 'object' && 'statusCode' in error && typeof error.statusCode === 'number' ? error.statusCode : undefined
    reply.type('application/problem+json')
    if (status === 401) reply.header('WWW-Authenticate', 'Bearer realm="dobra"').header('Cache-Control', 'no-store')
    if (error instanceof ZodError) {
      return reply.code(400).send(problem(400, 'invalid-input', 'Entrada inválida.'))
    }
    if (error instanceof Problem) {
      return reply.code(error.statusCode).send(problem(error.statusCode, error.reason, error.message))
    }
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send(problem(status, `http-${status}`, 'Requisição inválida.'))
    }
    return reply.code(500).send(problem(500, 'internal-error', 'Erro interno.'))
  })

  app.get('/health', async () => {
    if (options) await checkDatabase(options.db)
    return { status: 'ok' }
  })
  app.get('/ready', async () => {
    try {
      if (options) await checkDatabase(options.db)
      if (options?.ready && !options.ready()) throw new Error('Worker unavailable')
      return { status: 'ready' }
    } catch {
      throw new Problem(503, 'service-unavailable', 'Serviço temporariamente indisponível.')
    }
  })
  if (options) {
    app.register(swagger, {
      openapi: {
        openapi: '3.0.3',
        info: { title: 'Dobra', version: '1.0.0', description: 'Simulação educacional sem dinheiro real.' },
        components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      },
      transform: describeRoute,
    })
    app.register(swaggerUi, { routePrefix: '/docs', uiConfig: { validatorUrl: null } })
    app.register(rateLimit, { global: false })
    app.register(async api => {
      api.setSerializerCompiler(serializerCompiler)
      const authorize = registerAuth(api, options.db, options.key)
      registerAccounts(api, options.db, authorize)
      registerKeys(api, options.db, authorize)
      registerTransfers(api, options.db, authorize)
      registerWebhooks(api, options.db, authorize, options.webhookKey, options.resolve)
    })
    if (options.webDir) {
      registerWeb(app, options.webDir)
    }
  }
  return app
}

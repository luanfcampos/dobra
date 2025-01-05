import Fastify from 'fastify'
import { randomUUID } from 'node:crypto'
import { STATUS_CODES } from 'node:http'

function problem(status: number, reason: string, detail: string) {
  return {
    type: `urn:dobra:problem:${reason}`,
    title: STATUS_CODES[status] ?? 'Error',
    status,
    detail,
    instance: `urn:uuid:${randomUUID()}`,
  }
}

export function createApp(checkHealth: () => Promise<void> = async () => {}) {
  const app = Fastify({
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  })

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).type('application/problem+json')
      .send(problem(404, 'not-found', 'Recurso não encontrado.')))

  app.setErrorHandler((error, _request, reply) => {
    const status = error.statusCode
    reply.type('application/problem+json')
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send(problem(status, `http-${status}`, 'Requisição inválida.'))
    }
    return reply.code(500).send(problem(500, 'internal-error', 'Erro interno.'))
  })

  app.get('/health', async () => {
    await checkHealth()
    return { status: 'ok' }
  })
  return app
}

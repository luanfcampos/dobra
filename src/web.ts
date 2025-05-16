import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.map': 'application/json; charset=utf-8',
}

const CSP = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"

export function resolveWebDir(moduleUrl: string): string {
  return fileURLToPath(new URL('../web/dist', moduleUrl))
}

export function registerWeb(app: FastifyInstance, webDir: string) {
  const files = new Map<string, string>()

  function scan(dir: string, base = '') {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const rel = base ? `${base}/${entry}` : entry
      if (statSync(full).isDirectory()) {
        scan(full, rel)
      } else {
        files.set(`/${rel}`, full)
      }
    }
  }

  if (existsSync(webDir) && statSync(webDir).isDirectory()) {
    scan(webDir)
  }

  function addHeaders(reply: FastifyReply) {
    reply.header('Content-Security-Policy', CSP)
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Referrer-Policy', 'no-referrer')
  }

  app.get('/', async (_request: FastifyRequest, reply: FastifyReply) => {
    const indexPath = files.get('/index.html')
    if (!indexPath) return reply.code(404).send()
    addHeaders(reply)
    reply.type('text/html; charset=utf-8')
    return createReadStream(indexPath)
  })

  app.get('/app/*', async (request: FastifyRequest<{ Params: { '*': string } }>, reply: FastifyReply) => {
    const raw = request.params['*']
    if (!raw || raw.includes('..')) return reply.code(404).send()
    const key = `/${raw}`
    const filePath = files.get(key)
    if (!filePath) return reply.code(404).send()
    const ext = extname(filePath).toLowerCase()
    const mime = MIME_TYPES[ext] ?? 'application/octet-stream'
    addHeaders(reply)
    reply.type(mime)
    return createReadStream(filePath)
  })
}
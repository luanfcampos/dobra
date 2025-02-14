import { pino } from 'pino'
import type { DestinationStream } from 'pino'

export function createLogger(destination?: DestinationStream) {
  return pino({
    base: null,
    redact: {
      paths: ['req.headers', 'req.body', 'res.body', 'headers', 'body', 'url',
        'token', 'secret', 'password', 'authorization', 'signature', 'err'],
      remove: true,
    },
  }, destination ?? process.stdout)
}

export const logger = createLogger()

import { request } from 'node:https'
import { isIP } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { Webhook } from 'standardwebhooks'
import { destination, type Resolve } from './destination.ts'

export interface Notification {
  id: string
  type: string
  data: unknown
}

interface Post {
  target: Awaited<ReturnType<typeof destination>>
  headers: Record<string, string>
  body: Buffer
  signal: AbortSignal
}

export type Transport = (post: Post) => Promise<number>
export interface DeliveryOptions {
  resolve?: Resolve
  transport?: Transport
  now?: () => Date
}

const postHttps: Transport = ({ target, headers, body, signal }) =>
  new Promise((resolve, reject) => {
    const { url, address, host } = target
    const req = request({
      method: 'POST', hostname: address, port: url.port || 443,
      path: url.pathname + url.search, headers, signal,
      agent: false, rejectUnauthorized: true, servername: isIP(host) ? '' : host,
      checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
    }, response => {
      response.on('error', reject)
      response.once('end', () => resolve(response.statusCode ?? 0))
      response.resume()
    })
    req.on('error', reject)
    req.end(body)
  })

export async function sendWebhook(url: string, secret: string, event: Notification,
  options: DeliveryOptions = {}) {
  const signal = AbortSignal.timeout(5000)
  const target = await destination(url, options.resolve, signal)
  const body = Buffer.from(JSON.stringify(event))
  const timestamp = options.now?.() ?? new Date()
  const headers = {
    Host: target.url.host,
    'content-type': 'application/json',
    'content-length': String(body.length),
    'webhook-id': event.id,
    'webhook-timestamp': String(Math.floor(timestamp.getTime() / 1000)),
    'webhook-signature': new Webhook(secret).sign(event.id, timestamp, body),
  }
  signal.throwIfAborted()
  return (options.transport ?? postHttps)({ target, body, headers, signal })
}

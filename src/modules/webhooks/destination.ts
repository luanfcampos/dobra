import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { Problem } from '../../errors.ts'

export type Resolve = (host: string, signal: AbortSignal) => Promise<string[]>

function noData(error: NodeJS.ErrnoException): string[] {
  if (error.code === 'ENODATA') return []
  throw error
}

const resolveAll: Resolve = async (host, signal) => {
  const resolver = new Resolver({ timeout: 2000, tries: 2 })
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const answers = await Promise.all([
      resolver.resolve4(host).catch(noData), resolver.resolve6(host).catch(noData),
    ])
    return answers.flat()
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

function isPublic(address: string) {
  if (!isIP(address) || address.includes('%')) return false
  const ip = ipaddr.process(address)
  if (ip.range() !== 'unicast') return false
  if (ip instanceof ipaddr.IPv4) return ip.toString() !== '168.63.129.16'
  return ip.match(ipaddr.IPv6.parse('2000::'), 3) &&
    !ip.match(ipaddr.IPv6.parse('2001::'), 23) &&
    !ip.match(ipaddr.IPv6.parse('3fff::'), 20)
}

export async function destination(raw: string, resolve: Resolve = resolveAll,
  signal: AbortSignal = AbortSignal.timeout(5000)) {
  const invalid = () => new Problem(400, 'invalid-destination', 'Destino HTTPS inválido.')
  if (!URL.canParse(raw)) throw invalid()
  const url = new URL(raw)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (url.protocol !== 'https:' || url.username || url.password || url.hash ||
      /(^|\.)(localhost|local|internal)\.?$/i.test(host)) throw invalid()
  signal.throwIfAborted()
  const addresses = isIP(host) ? [host] : await resolve(host, signal).catch(() => { throw invalid() })
  if (!addresses[0] || !addresses.every(isPublic)) throw invalid()
  signal.throwIfAborted()
  return { url, host, address: addresses[0] }
}

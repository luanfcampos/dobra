export type Route = 'login' | 'home' | 'accounts' | 'statement' | 'transfer' | 'refund' | 'test-deposit'

const SIMPLE_ROUTES = new Set<Route>(['login', 'home', 'accounts', 'statement', 'transfer', 'test-deposit'])

export function parseRoute(hash: string): Route | null {
  const path = hash.startsWith('#') ? hash.slice(1) : hash
  if (!path.startsWith('/')) return null
  const segments = path.slice(1).split('/')
  const name = segments[0] ?? ''
  if (name === 'refund') return segments.length === 2 && segments[1] ? 'refund' : null
  return SIMPLE_ROUTES.has(name as Route) ? (name as Route) : null
}

export function parseRefundId(hash: string): string | null {
  const path = hash.startsWith('#') ? hash.slice(1) : hash
  if (!path.startsWith('/')) return null
  const segments = path.slice(1).split('/')
  if (segments[0] !== 'refund' || segments.length !== 2 || !segments[1]) return null
  try {
    const id = decodeURIComponent(segments[1])
    return id || null
  } catch {
    return null
  }
}

export function routeToHash(route: Route, refundId?: string): string {
  if (route === 'refund' && refundId) return `#/refund/${encodeURIComponent(refundId)}`
  return `#/${route}`
}

export type Route = 'login' | 'home' | 'accounts' | 'statement' | 'transfer' | 'refund' | 'test-deposit'

const SIMPLE_ROUTES = new Set<Route>(['login', 'home', 'accounts', 'statement', 'transfer', 'test-deposit'])

export function parseRoute(hash: string): Route | null {
  const path = hash.startsWith('#') ? hash.slice(1) : hash
  if (!path.startsWith('/')) return null
  const segments = path.slice(1).split('/')
  const name = segments[0] ?? ''
  if (name === 'refund') return segments[1] ? 'refund' : null
  return SIMPLE_ROUTES.has(name as Route) ? (name as Route) : null
}

export function routeToHash(route: Route): string {
  return `#/${route}`
}

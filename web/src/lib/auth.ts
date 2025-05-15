const TOKEN_KEY = 'dobra_token'
const TOKEN_EXPIRY_KEY = 'dobra_token_expiry'
const LAST_ROUTE_KEY = 'dobra_last_route'

export function getToken(): string | null {
  const token = sessionStorage.getItem(TOKEN_KEY)
  const expiry = sessionStorage.getItem(TOKEN_EXPIRY_KEY)
  if (!token || !expiry) return null
  if (Date.now() > parseInt(expiry, 10)) {
    clearAuth()
    return null
  }
  return token
}

export function setToken(token: string, expiresIn = 15 * 60 * 1000): void {
  sessionStorage.setItem(TOKEN_KEY, token)
  sessionStorage.setItem(TOKEN_EXPIRY_KEY, String(Date.now() + expiresIn))
}

export function clearAuth(): void {
  sessionStorage.removeItem(TOKEN_KEY)
  sessionStorage.removeItem(TOKEN_EXPIRY_KEY)
}

export function getLastRoute(): string {
  return sessionStorage.getItem(LAST_ROUTE_KEY) ?? '#/home'
}

export function setLastRoute(route: string): void {
  sessionStorage.setItem(LAST_ROUTE_KEY, route)
}

export function isAuthenticated(): boolean {
  return getToken() !== null
}
let token: string | null = null
let expiresAt = 0
let lastRoute = '#/home'

export function getToken(): string | null {
  if (!token) return null
  if (Date.now() >= expiresAt) {
    clearAuth()
    return null
  }
  return token
}

export function setToken(newToken: string, expiresInSeconds: number): void {
  token = newToken
  expiresAt = Date.now() + expiresInSeconds * 1000
}

export function clearAuth(): void {
  token = null
  expiresAt = 0
}

export function getLastRoute(): string {
  return lastRoute
}

export function setLastRoute(route: string): void {
  lastRoute = route
}

export function isAuthenticated(): boolean {
  return getToken() !== null
}

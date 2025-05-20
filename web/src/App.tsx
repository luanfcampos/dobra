import { useState, useEffect, useCallback } from 'react'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { HomeScreen } from './screens/HomeScreen.tsx'
import { AccountsScreen } from './screens/AccountsScreen.tsx'
import { StatementScreen } from './screens/StatementScreen.tsx'
import { TransferScreen } from './screens/TransferScreen.tsx'
import { RefundScreen } from './screens/RefundScreen.tsx'
import { Disclaimer } from './components/Disclaimer.tsx'
import { clearAuth, getLastRoute, setLastRoute, isAuthenticated } from './lib/auth.ts'
import { parseRefundId, parseRoute, routeToHash, type Route } from './lib/routes.ts'
import type { MappedError } from './lib/errors.ts'

function requiresAuth(route: Route): boolean {
  return route !== 'login' && route !== 'test-deposit'
}

function hashFor(route: Route, refundId: string | null): string {
  return route === 'refund' && refundId ? routeToHash('refund', refundId) : routeToHash(route)
}

function initialRoute(): Route {
  const parsed = parseRoute(window.location.hash)
  const target = parsed ?? (isAuthenticated() ? 'home' : 'login')
  if (requiresAuth(target) && !isAuthenticated()) {
    setLastRoute(hashFor(target, parseRefundId(window.location.hash)))
    return 'login'
  }
  return target
}

export function App() {
  const [route, setRoute] = useState<Route>(() => initialRoute())
  const [refundId, setRefundId] = useState<string | null>(() => parseRefundId(window.location.hash))
  const [authenticated, setAuthenticated] = useState<boolean>(() => isAuthenticated())
  const [loginNotice, setLoginNotice] = useState<string | null>(null)

  const navigate = useCallback((newRoute: Route, newRefundId: string | null = null) => {
    setRoute(newRoute)
    setRefundId(newRefundId)
    if (newRoute !== 'login') setLastRoute(hashFor(newRoute, newRefundId))
    window.location.hash = hashFor(newRoute, newRefundId)
  }, [])

  useEffect(() => {
    if (parseRoute(window.location.hash) !== route) {
      window.history.replaceState(null, '', hashFor(route, refundId))
    }
  }, [route, refundId])

  useEffect(() => {
    const onHashChange = () => {
      const next = parseRoute(window.location.hash)
      if (next === null) return
      const nextRefundId = parseRefundId(window.location.hash)
      if (requiresAuth(next) && !isAuthenticated()) {
        setLastRoute(hashFor(next, nextRefundId))
        setAuthenticated(false)
        setRoute('login')
        setRefundId(null)
        window.history.replaceState(null, '', routeToHash('login'))
        return
      }
      setAuthenticated(isAuthenticated())
      setRoute(next)
      setRefundId(nextRefundId)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const handleLogin = useCallback(() => {
    setAuthenticated(true)
    setLoginNotice(null)
    const saved = getLastRoute()
    const target = parseRoute(saved) ?? 'home'
    const targetRefundId = parseRefundId(saved)
    navigate(requiresAuth(target) ? target : 'home', target === 'refund' ? targetRefundId : null)
  }, [navigate])

  const handleLogout = useCallback(() => {
    clearAuth()
    setAuthenticated(false)
    setLoginNotice(null)
    navigate('login')
  }, [navigate])

  const handleAuthError = useCallback((authError: MappedError) => {
    clearAuth()
    setAuthenticated(false)
    setLoginNotice(authError.message)
    if (requiresAuth(route)) setLastRoute(hashFor(route, refundId))
    setRoute('login')
    setRefundId(null)
    window.location.hash = routeToHash('login')
  }, [route, refundId])

  const showScreen = !requiresAuth(route) || authenticated

  return (
    <>
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>
      <main id="conteudo" tabIndex={-1}>
        {route === 'login' && <LoginScreen onLogin={handleLogin} notice={loginNotice} />}
        {showScreen && route !== 'login' && (
          <>
            {route === 'home' && (
              <HomeScreen onNavigate={navigate} onLogout={handleLogout} onAuthError={handleAuthError} />
            )}
            {route === 'accounts' && (
              <AccountsScreen onLogout={handleLogout} onAuthError={handleAuthError} />
            )}
            {route === 'statement' && (
              <StatementScreen onLogout={handleLogout} onAuthError={handleAuthError} />
            )}
            {route === 'transfer' && (
              <TransferScreen onLogout={handleLogout} onAuthError={handleAuthError} />
            )}
            {route === 'refund' && refundId && (
              <RefundScreen
                key={refundId}
                transferId={refundId}
                onLogout={handleLogout}
                onAuthError={handleAuthError}
              />
            )}
            {route === 'test-deposit' && <div>Depósito de teste (em construção)</div>}
          </>
        )}
      </main>
      <Disclaimer />
    </>
  )
}

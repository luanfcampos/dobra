import { useState, useEffect, useCallback } from 'react'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { HomeScreen } from './screens/HomeScreen.tsx'
import { AccountsScreen } from './screens/AccountsScreen.tsx'
import { StatementScreen } from './screens/StatementScreen.tsx'
import { TransferScreen } from './screens/TransferScreen.tsx'
import { Disclaimer } from './components/Disclaimer.tsx'
import { clearAuth, getLastRoute, setLastRoute, isAuthenticated } from './lib/auth.ts'
import { parseRoute, routeToHash, type Route } from './lib/routes.ts'
import type { MappedError } from './lib/errors.ts'

function requiresAuth(route: Route): boolean {
  return route !== 'login' && route !== 'test-deposit'
}

function initialRoute(): Route {
  const parsed = parseRoute(window.location.hash)
  const target = parsed ?? (isAuthenticated() ? 'home' : 'login')
  if (requiresAuth(target) && !isAuthenticated()) {
    setLastRoute(routeToHash(target))
    return 'login'
  }
  return target
}

export function App() {
  const [route, setRoute] = useState<Route>(() => initialRoute())
  const [authenticated, setAuthenticated] = useState<boolean>(() => isAuthenticated())
  const [loginNotice, setLoginNotice] = useState<string | null>(null)

  const navigate = useCallback((newRoute: Route) => {
    setRoute(newRoute)
    if (newRoute !== 'login') setLastRoute(routeToHash(newRoute))
    window.location.hash = routeToHash(newRoute)
  }, [])

  useEffect(() => {
    if (parseRoute(window.location.hash) !== route) {
      window.history.replaceState(null, '', routeToHash(route))
    }
  }, [route])

  useEffect(() => {
    const onHashChange = () => {
      const next = parseRoute(window.location.hash)
      if (next === null) return
      if (requiresAuth(next) && !isAuthenticated()) {
        setLastRoute(routeToHash(next))
        setAuthenticated(false)
        setRoute('login')
        window.history.replaceState(null, '', routeToHash('login'))
        return
      }
      setAuthenticated(isAuthenticated())
      setRoute(next)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const handleLogin = useCallback(() => {
    setAuthenticated(true)
    setLoginNotice(null)
    const target = parseRoute(getLastRoute()) ?? 'home'
    navigate(requiresAuth(target) ? target : 'home')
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
    if (requiresAuth(route)) setLastRoute(routeToHash(route))
    setRoute('login')
    window.location.hash = routeToHash('login')
  }, [route])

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
            {route === 'refund' && <div>Devolver (em construção)</div>}
            {route === 'test-deposit' && <div>Depósito de teste (em construção)</div>}
          </>
        )}
      </main>
      <Disclaimer />
    </>
  )
}

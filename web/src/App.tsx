import { useState, useEffect, useCallback } from 'react'
import { LoginScreen } from './screens/LoginScreen.tsx'
import { HomeScreen } from './screens/HomeScreen.tsx'
import { Disclaimer } from './components/Disclaimer.tsx'
import { ErrorToast } from './components/ErrorToast.tsx'
import { getToken, clearAuth, getLastRoute, setLastRoute, isAuthenticated } from './lib/auth.ts'
import type { MappedError } from './lib/errors.ts'

type Route = 'login' | 'home' | 'accounts' | 'statement' | 'transfer' | 'refund' | 'test-deposit'

function parseHash(): Route {
  const hash = window.location.hash.slice(1)
  if (hash.startsWith('refund/')) return 'refund'
  const validRoutes: Route[] = ['login', 'home', 'accounts', 'statement', 'transfer', 'test-deposit']
  return validRoutes.includes(hash as Route) ? (hash as Route) : 'login'
}

export function App() {
  const [route, setRoute] = useState<Route>(() => parseHash())
  const [token, setToken] = useState<string | null>(() => getToken())
  const [error, setError] = useState<MappedError | null>(null)

  const navigate = useCallback((newRoute: Route) => {
    setRoute(newRoute)
    if (newRoute !== 'login') setLastRoute(`#/${newRoute}`)
    window.location.hash = newRoute
  }, [])

  const navigateString = useCallback((route: string) => {
    const r = route as Route
    setRoute(r)
    if (r !== 'login') setLastRoute(`#/${r}`)
    window.location.hash = r
  }, [])

  const handleLogin = useCallback((newToken: string) => {
    setToken(newToken)
    const target = getLastRoute()
    navigate(target.startsWith('#/') ? target.slice(2) as Route : 'home')
  }, [navigate])

  const handleLogout = useCallback(() => {
    clearAuth()
    setToken(null)
    navigate('login')
  }, [navigate])

  const handleError = useCallback((err: MappedError) => {
    setError(err)
    if (err.action === 'login') {
      handleLogout()
    }
  }, [handleLogout])

  const clearError = useCallback(() => setError(null), [])

  useEffect(() => {
    const onHashChange = () => {
      const newRoute = parseHash()
      if (newRoute !== route) {
        if (newRoute !== 'login' && !isAuthenticated()) {
          window.location.hash = 'login'
        } else {
          setRoute(newRoute)
        }
      }
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [route])

  const requiresAuth = route !== 'login' && route !== 'test-deposit'
  const showScreen = !requiresAuth || isAuthenticated()

  return (
    <>
      <a className="skip-link" href="#conteudo">
        Pular para o conteúdo
      </a>
      {error && <ErrorToast error={error} onClose={clearError} />}
      <main id="conteudo" tabIndex={-1}>
        {route === 'login' && <LoginScreen onLogin={handleLogin} />}
        {showScreen && route !== 'login' && (
          <>
            {route === 'home' && <HomeScreen onNavigate={navigateString} onLogout={handleLogout} />}
            {route === 'accounts' && <div>Contas e chaves (em construção)</div>}
            {route === 'statement' && <div>Extrato (em construção)</div>}
            {route === 'transfer' && <div>Transferir (em construção)</div>}
            {route === 'refund' && <div>Devolver (em construção)</div>}
            {route === 'test-deposit' && <div>Depósito de teste (em construção)</div>}
          </>
        )}
      </main>
      <Disclaimer />
    </>
  )
}
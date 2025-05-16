import { useState, type FormEvent } from 'react'
import { loginWithCredentials } from '../lib/session.ts'
import type { MappedError } from '../lib/errors.ts'

interface LoginScreenProps {
  onLogin: () => void
  notice?: string | null
}

export function LoginScreen({ onLogin, notice }: LoginScreenProps) {
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    setLoading(true)
    try {
      await loginWithCredentials(clientId, clientSecret)
      setClientSecret('')
      onLogin()
    } catch (err: unknown) {
      const mapped = err as MappedError
      setError(mapped?.message ?? 'Não foi possível entrar. Tente novamente.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <section id="entrar" className="screen" aria-labelledby="entrar-title">
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <span className="brand-name">dobra</span>
            <span className="brand-desc">carteira de simulação</span>
          </div>
          <span className="header-meta">Acesso à carteira</span>
        </div>
      </header>
      <div className="wrap login-grid">
        <div className="login-poster">
          <p className="poster-index" aria-hidden="true">01</p>
          <p className="eyebrow">Carteira de simulação</p>
          <h1 id="entrar-title">Entrar</h1>
          <p className="lead">Use as credenciais de um cliente criado pelo script. Não há cadastro nesta interface.</p>
          <p className="poster-strip">Sem dinheiro real</p>
        </div>
        <div className="panel">
          <form id="login-form" className="form-stack" noValidate onSubmit={handleSubmit}>
            {(error ?? notice) && (
              <div className="callout" role="alert">
                <p className="section-label">{error ? 'Erro' : 'Atenção'}</p>
                <p>{error ?? notice}</p>
              </div>
            )}
            <div className="field">
              <label htmlFor="login-client-id">client_id</label>
              <input
                id="login-client-id"
                name="client_id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                required
                disabled={loading}
              />
            </div>
            <div className="field">
              <label htmlFor="login-client-secret">client_secret</label>
              <input
                id="login-client-secret"
                name="client_secret"
                type="password"
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                autoComplete="off"
                required
                disabled={loading}
              />
            </div>
            <p className="field-hint">Use as credenciais geradas pelo comando abaixo. O token fica só na memória e expira em 15 minutos.</p>
            <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
              {loading ? 'Entrando...' : 'Entrar'}
            </button>
          </form>
          <div className="command-block">
            <h2 className="section-label">Gerar credenciais</h2>
            <pre tabIndex={0}><code>docker compose run --rm --no-deps migrate \
  node --experimental-strip-types scripts/create-client.ts \
  Demo accounts:read accounts:write transfers:read transfers:write</code></pre>
            <p className="field-hint">Use o <code>client_id</code> e o <code>client_secret</code> devolvidos pelo comando.</p>
          </div>
        </div>
      </div>
    </section>
  )
}
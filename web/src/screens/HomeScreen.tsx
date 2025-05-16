import { useState, useEffect } from 'react'
import { api } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import type { MappedError } from '../lib/errors.ts'
import type { Route } from '../lib/routes.ts'

interface HomeScreenProps {
  onNavigate: (route: Route) => void
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

export function HomeScreen({ onNavigate, onLogout, onAuthError }: HomeScreenProps) {
  const [accounts, setAccounts] = useState<Array<{ id: string; status: string; balanceCents: number; dailyLimitCents: number; createdAt: string }>>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadAccounts()
  }, [])

  const loadAccounts = async () => {
    try {
      setLoading(true)
      const result = await api.getAccounts()
      setAccounts(result.items)
      const firstAccount = result.items[0]
      if (firstAccount && !selectedAccountId) {
        setSelectedAccountId(firstAccount.id)
      } else if (firstAccount && !accounts.find(a => a.id === selectedAccountId)) {
        setSelectedAccountId(firstAccount.id)
      }
    } catch (err: unknown) {
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setError(mapped?.message ?? 'Não foi possível carregar as contas.')
    } finally {
      setLoading(false)
    }
  }

  const selectedAccount = accounts.find(a => a.id === selectedAccountId)

  return (
    <section id="inicio" className="screen" aria-labelledby="inicio-title">
      <header className="app-header">
        <div className="header-inner">
          <a className="brand" href="#/home" aria-label="Dobra, início">
            <span className="brand-name">dobra</span>
            <span className="brand-desc">carteira de simulação</span>
          </a>
          <nav className="app-nav" aria-label="Navegação da carteira">
            <a href="#/home" aria-current="page">Início</a>
            <button type="button" className="navlink" disabled>Extrato</button>
            <button type="button" className="navlink" onClick={() => onNavigate('accounts')}>Contas e chaves</button>
            <button type="button" className="navlink" onClick={onLogout}>Sair</button>
          </nav>
        </div>
      </header>
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 id="inicio-title" className="page-title">Início</h1>
            <p className="page-sub">Saldo, limite e movimentos recentes da conta selecionada.</p>
          </div>
          {accounts.length > 1 && (
            <div className="account-picker">
              <label htmlFor="account-select" className="sr-only">Conta</label>
              <select
                id="account-select"
                name="account"
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                disabled={loading}
              >
                {accounts.map(a => (
                  <option key={a.id} value={a.id}>
                    Conta {a.id.slice(0, 8)} · {a.status}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {error && (
          <div className="callout" role="alert" style={{ marginBottom: '24px' }}>
            <p className="section-label">Erro</p>
            <p>{error}</p>
          </div>
        )}

        {selectedAccount && (
          <div className="home-top">
            <section className="hero" aria-label={`Saldo da conta ${selectedAccount.id.slice(0, 8)}`}>
              <div className="hero-top">
                <p className="hero-label">Saldo disponível</p>
                <span className="status-chip">{selectedAccount.status}</span>
              </div>
              <p className="balance">{formatAmount(selectedAccount.balanceCents)}</p>
              <dl className="hero-meta">
                <div>
                  <dt>Limite diário</dt>
                  <dd>{formatAmount(selectedAccount.dailyLimitCents)}</dd>
                </div>
                <div>
                  <dt>Conta</dt>
                  <dd>{selectedAccount.id.slice(0, 8)}</dd>
                </div>
              </dl>
            </section>

            <div className="action-panel">
              <h2>Ações</h2>
              <button type="button" className="btn btn-primary" onClick={() => onNavigate('transfer')}>Transferir</button>
              <button type="button" className="btn btn-secondary" onClick={() => onNavigate('accounts')}>Chaves</button>
            </div>
          </div>
        )}

        <div className="section-head">
          <h2>Extrato recente</h2>
          <button type="button" className="text-link" onClick={() => onNavigate('statement')}>Ver extrato completo</button>
        </div>
        <p className="field-hint statement-note">Horários em America/Sao_Paulo.</p>

        <div>Extrato (em construção)</div>
      </div>
    </section>
  )
}
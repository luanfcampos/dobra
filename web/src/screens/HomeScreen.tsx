import { useState, useEffect, useCallback, useRef } from 'react'
import { api, type Account, type StatementItem } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import type { MappedError } from '../lib/errors.ts'
import type { Route } from '../lib/routes.ts'
import { AppHeader } from '../components/AppHeader.tsx'
import { StatementList } from '../components/StatementList.tsx'

interface HomeScreenProps {
  onNavigate: (route: Route) => void
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

const RECENT_LIMIT = 5

export function HomeScreen({ onNavigate, onLogout, onAuthError }: HomeScreenProps) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<MappedError | null>(null)
  const [recent, setRecent] = useState<StatementItem[]>([])
  const [recentAccountId, setRecentAccountId] = useState('')
  const [recentLoading, setRecentLoading] = useState(false)
  const [recentError, setRecentError] = useState<MappedError | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const mounted = useRef(true)
  const recentRequest = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const loadAccounts = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const result = await api.getAccounts()
      if (!mounted.current) return
      setAccounts(result.items)
      setSelectedId(previous => {
        if (previous && result.items.some(account => account.id === previous)) return previous
        return result.items[0]?.id ?? ''
      })
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setError(mapped ?? { message: 'Não foi possível carregar as contas.', action: 'generic' })
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [onAuthError])

  useEffect(() => {
    void loadAccounts()
  }, [loadAccounts])

  const loadRecent = useCallback(async (accountId: string) => {
    const requestId = ++recentRequest.current
    setRecentAccountId(accountId)
    setRecentLoading(true)
    setRecentError(null)
    setRecent([])
    try {
      const page = await api.getStatement(accountId, undefined, RECENT_LIMIT)
      if (!mounted.current || requestId !== recentRequest.current) return
      setRecent(page.items)
    } catch (err: unknown) {
      if (!mounted.current || requestId !== recentRequest.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setRecentError(mapped ?? { message: 'Não foi possível carregar o extrato recente.', action: 'generic' })
      if (mapped?.message === 'Conta não disponível.') void loadAccounts()
    } finally {
      if (mounted.current && requestId === recentRequest.current) setRecentLoading(false)
    }
  }, [onAuthError, loadAccounts])

  useEffect(() => {
    if (!selectedId) {
      setRecent([])
      setRecentError(null)
      return
    }
    void loadRecent(selectedId)
  }, [selectedId, loadRecent])

  const selectedAccount = accounts.find(account => account.id === selectedId) ?? null
  const recentPending = recentLoading || (selectedId !== '' && recentAccountId !== selectedId)

  function handleSelect(id: string) {
    setSelectedId(id)
    setRecent([])
    const account = accounts.find(item => item.id === id)
    if (account) {
      setAnnouncement(`Conta final ${accountFinal(account.id)} selecionada. Saldo ${formatAmount(account.balanceCents)}.`)
    }
  }

  return (
    <section id="inicio" className="screen" aria-labelledby="inicio-title">
      <AppHeader current="home" onLogout={onLogout} />
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 id="inicio-title" className="page-title">Início</h1>
            <p className="page-sub">Saldo, limite e movimentos recentes da conta selecionada.</p>
          </div>
          {!loading && accounts.length > 1 && (
            <div className="account-picker">
              <label htmlFor="account-select">Conta</label>
              <select
                id="account-select"
                name="account"
                value={selectedId}
                onChange={(event) => handleSelect(event.target.value)}
              >
                {accounts.map((account, index) => (
                  <option key={account.id} value={account.id}>
                    Conta {index + 1} · final {accountFinal(account.id)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {loading && (
          <p className="state-note" role="status">Carregando contas...</p>
        )}

        {!loading && error && (
          <div className="callout" role="alert">
            <p className="section-label">{error.action === 'retry' && /conex/i.test(error.message) ? 'Sem conexão' : 'Erro'}</p>
            <p>{error.message}</p>
            <button type="button" className="btn btn-secondary state-action" onClick={() => void loadAccounts()}>
              Tentar novamente
            </button>
          </div>
        )}

        {!loading && !error && accounts.length === 0 && (
          <div className="empty-state" role="status">
            <h2>Nenhuma conta ainda</h2>
            <p>Este cliente não tem contas. Crie a primeira para ver saldo e extrato.</p>
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('accounts')}>
              Criar conta
            </button>
          </div>
        )}

        {!loading && !error && selectedAccount && (
          <div className="home-top">
            <section className="hero" aria-label={`Saldo da conta final ${accountFinal(selectedAccount.id)}`}>
              <div className="hero-top">
                <p className="hero-label">Saldo disponível</p>
                <span className={`status-chip${selectedAccount.status === 'BLOCKED' ? ' status-chip--blocked' : ''}`}>
                  {accountStatusLabel(selectedAccount.status)}
                </span>
              </div>
              <p className="balance">{formatAmount(selectedAccount.balanceCents)}</p>
              <dl className="hero-meta">
                <div>
                  <dt>Limite diário</dt>
                  <dd>{formatAmount(selectedAccount.dailyLimitCents)}</dd>
                </div>
                <div>
                  <dt>Conta</dt>
                  <dd>final {accountFinal(selectedAccount.id)}</dd>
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
        <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

        <div className="section-head">
          <h2>Extrato recente</h2>
          <button type="button" className="text-link" onClick={() => onNavigate('statement')}>Ver extrato completo</button>
        </div>
        <p className="field-hint statement-note">Horários em America/Sao_Paulo.</p>

        {selectedAccount && recentPending && (
          <p className="state-note" role="status">Carregando extrato...</p>
        )}

        {selectedAccount && !recentPending && recentError && (
          <div className="callout" role="alert">
            <p className="section-label">{recentError.action === 'retry' && /conex/i.test(recentError.message) ? 'Sem conexão' : 'Erro'}</p>
            <p>{recentError.message}</p>
            <button type="button" className="btn btn-secondary state-action" onClick={() => void loadRecent(selectedId)}>
              Tentar novamente
            </button>
          </div>
        )}

        {selectedAccount && !recentPending && !recentError && recent.length === 0 && (
          <div className="empty-state state-compact" role="status">
            <h3>Nenhum lançamento ainda</h3>
            <p>Depósitos, transferências e devoluções aparecem aqui.</p>
          </div>
        )}

        {selectedAccount && !recentPending && !recentError && recent.length > 0 && (
          <StatementList items={recent} label={`Extrato recente da conta final ${accountFinal(selectedAccount.id)}`} />
        )}
      </div>
    </section>
  )
}

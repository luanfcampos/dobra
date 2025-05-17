import { useState, useEffect, useCallback, useRef } from 'react'
import { api, type Account } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import type { MappedError } from '../lib/errors.ts'
import { AppHeader } from '../components/AppHeader.tsx'

interface AccountsScreenProps {
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

export function AccountsScreen({ onLogout, onAuthError }: AccountsScreenProps) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<MappedError | null>(null)
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<MappedError | null>(null)
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [copiedId, setCopiedId] = useState('')
  const mounted = useRef(true)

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

  async function handleCreate() {
    setCreating(true)
    setCreateError(null)
    setFeedback(null)
    setCopiedId('')
    try {
      const created = await api.createAccount()
      if (!mounted.current) return
      setAccounts(previous => previous.some(account => account.id === created.id) ? previous : [...previous, created])
      setFeedback({ kind: 'ok', text: 'Conta criada. Copie o ID para usar no depósito de teste.' })
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setCreateError(mapped ?? { message: 'Não foi possível criar a conta.', action: 'generic' })
    } finally {
      if (mounted.current) setCreating(false)
    }
  }

  async function copyId(id: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(id)
      setCopiedId(id)
      setFeedback({ kind: 'ok', text: 'ID copiado.' })
    } catch {
      setCopiedId('')
      setFeedback({ kind: 'error', text: 'Não foi possível copiar. Selecione o ID e copie manualmente.' })
    }
  }

  return (
    <section id="contas" className="screen" aria-labelledby="contas-title">
      <AppHeader current="accounts" onLogout={onLogout} />
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 id="contas-title" className="page-title">Contas e chaves</h1>
            <p className="page-sub">Crie contas e copie o ID da conta para o depósito de teste.</p>
          </div>
        </div>

        <section className="panel accounts-panel" aria-labelledby="accounts-title">
          <div className="section-head">
            <h2 id="accounts-title">Suas contas</h2>
            <button type="button" className="btn btn-primary" onClick={() => void handleCreate()} disabled={creating}>
              {creating ? 'Criando...' : 'Criar conta'}
            </button>
          </div>

          {createError && (
            <div className="callout" role="alert">
              <p className="section-label">Erro</p>
              <p>{createError.message}</p>
            </div>
          )}
          {feedback && (
            <p
              className={feedback.kind === 'error' ? 'state-note state-note--error' : 'state-note'}
              role={feedback.kind === 'error' ? 'alert' : 'status'}
            >
              {feedback.text}
            </p>
          )}

          {loading && <p className="state-note" role="status">Carregando contas...</p>}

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
              <h3>Nenhuma conta ainda</h3>
              <p>Crie a primeira conta para copiar o ID e começar a usar a carteira.</p>
            </div>
          )}

          {!loading && !error && accounts.length > 0 && (
            <ul className="account-list" aria-label="Contas do cliente">
              {accounts.map(account => (
                <li key={account.id} className="account-card">
                  <div className="account-main">
                    <p className="account-label">
                      Conta final {accountFinal(account.id)}
                      <span className={`status-chip${account.status === 'BLOCKED' ? ' status-chip--blocked' : ''}`}>
                        {accountStatusLabel(account.status)}
                      </span>
                    </p>
                    <code className="key account-id">{account.id}</code>
                    <p className="account-balance">Saldo: <strong>{formatAmount(account.balanceCents)}</strong></p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    aria-label={`Copiar ID da conta ${account.id}`}
                    onClick={() => void copyId(account.id)}
                  >
                    {copiedId === account.id ? 'Copiado' : 'Copiar ID'}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </section>
  )
}

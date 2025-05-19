import { useState, useEffect, useCallback, useRef } from 'react'
import { api, type Account, type StatementItem } from '../lib/api.ts'
import { accountFinal } from '../lib/accounts.ts'
import { mergeStatementItems } from '../lib/statement.ts'
import type { MappedError } from '../lib/errors.ts'
import { AppHeader } from '../components/AppHeader.tsx'
import { StatementList } from '../components/StatementList.tsx'

interface StatementScreenProps {
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

const PAGE_SIZE = 20

export function StatementScreen({ onLogout, onAuthError }: StatementScreenProps) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [accountsLoading, setAccountsLoading] = useState(true)
  const [accountsError, setAccountsError] = useState<MappedError | null>(null)
  const [selectedId, setSelectedId] = useState('')
  const [items, setItems] = useState<StatementItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [statementAccountId, setStatementAccountId] = useState('')
  const [statementLoading, setStatementLoading] = useState(false)
  const [statementError, setStatementError] = useState<MappedError | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [moreError, setMoreError] = useState<MappedError | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const mounted = useRef(true)
  const statementRequest = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true)
    setAccountsError(null)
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
      setAccountsError(mapped ?? { message: 'Não foi possível carregar as contas.', action: 'generic' })
    } finally {
      if (mounted.current) setAccountsLoading(false)
    }
  }, [onAuthError])

  useEffect(() => {
    void loadAccounts()
  }, [loadAccounts])

  const loadStatement = useCallback(async (accountId: string) => {
    const requestId = ++statementRequest.current
    setStatementAccountId(accountId)
    setStatementLoading(true)
    setStatementError(null)
    setMoreError(null)
    setLoadingMore(false)
    setItems([])
    setNextCursor(null)
    setAnnouncement('')
    try {
      const page = await api.getStatement(accountId, undefined, PAGE_SIZE)
      if (!mounted.current || requestId !== statementRequest.current) return
      setItems(page.items)
      setNextCursor(page.nextCursor)
    } catch (err: unknown) {
      if (!mounted.current || requestId !== statementRequest.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setStatementError(mapped ?? { message: 'Não foi possível carregar o extrato.', action: 'generic' })
      if (mapped?.message === 'Conta não disponível.') void loadAccounts()
    } finally {
      if (mounted.current && requestId === statementRequest.current) setStatementLoading(false)
    }
  }, [onAuthError, loadAccounts])

  useEffect(() => {
    if (!selectedId) return
    void loadStatement(selectedId)
  }, [selectedId, loadStatement])

  const loadMore = useCallback(async () => {
    if (!selectedId || !nextCursor || loadingMore) return
    const requestId = statementRequest.current
    const cursor = nextCursor
    setLoadingMore(true)
    setMoreError(null)
    try {
      const page = await api.getStatement(selectedId, cursor, PAGE_SIZE)
      if (!mounted.current || requestId !== statementRequest.current) return
      setItems(previous => mergeStatementItems(previous, page.items))
      setNextCursor(page.nextCursor)
      setAnnouncement(
        page.items.length === 1
          ? '1 lançamento carregado.'
          : `${page.items.length} lançamentos carregados.`,
      )
    } catch (err: unknown) {
      if (!mounted.current || requestId !== statementRequest.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setMoreError(mapped ?? { message: 'Não foi possível carregar mais lançamentos.', action: 'generic' })
      if (mapped?.message === 'Conta não disponível.') void loadAccounts()
    } finally {
      if (mounted.current && requestId === statementRequest.current) setLoadingMore(false)
    }
  }, [selectedId, nextCursor, loadingMore, onAuthError, loadAccounts])

  const selectedAccount = accounts.find(account => account.id === selectedId) ?? null
  const statementPending = statementLoading || (selectedId !== '' && statementAccountId !== selectedId)

  return (
    <section id="extrato" className="screen" aria-labelledby="extrato-title">
      <AppHeader current="statement" onLogout={onLogout} />
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 id="extrato-title" className="page-title">Extrato</h1>
            <p className="page-sub">Entradas e saídas da conta selecionada, do mais recente para o mais antigo.</p>
          </div>
          {!accountsLoading && !accountsError && accounts.length > 1 && (
            <div className="account-picker">
              <label htmlFor="statement-account-select">Conta</label>
              <select
                id="statement-account-select"
                name="statementAccount"
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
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

        {accountsLoading && <p className="state-note" role="status">Carregando contas...</p>}

        {!accountsLoading && accountsError && (
          <div className="callout" role="alert">
            <p className="section-label">
              {accountsError.action === 'retry' && /conex/i.test(accountsError.message) ? 'Sem conexão' : 'Erro'}
            </p>
            <p>{accountsError.message}</p>
            <button type="button" className="btn btn-secondary state-action" onClick={() => void loadAccounts()}>
              Tentar novamente
            </button>
          </div>
        )}

        {!accountsLoading && !accountsError && accounts.length === 0 && (
          <div className="empty-state" role="status">
            <h2>Nenhuma conta ainda</h2>
            <p>Este cliente não tem contas. Crie a primeira para ver o extrato.</p>
            <a className="btn btn-primary" href="#/accounts">Criar conta</a>
          </div>
        )}

        {!accountsLoading && !accountsError && selectedAccount && (
          <>
            <p className="field-hint statement-note">
              Horários em America/Sao_Paulo. Conta final {accountFinal(selectedAccount.id)}.
            </p>

            {statementPending && <p className="state-note" role="status">Carregando extrato...</p>}

            {!statementPending && statementError && (
              <div className="callout" role="alert">
                <p className="section-label">
                  {statementError.action === 'retry' && /conex/i.test(statementError.message) ? 'Sem conexão' : 'Erro'}
                </p>
                <p>{statementError.message}</p>
                <button type="button" className="btn btn-secondary state-action" onClick={() => void loadStatement(selectedId)}>
                  Tentar novamente
                </button>
              </div>
            )}

            {!statementPending && !statementError && items.length === 0 && (
              <div className="empty-state" role="status">
                <h2>Nenhum lançamento ainda</h2>
                <p>Depósitos, transferências e devoluções aparecem aqui.</p>
              </div>
            )}

            {!statementPending && !statementError && items.length > 0 && (
              <>
                <StatementList items={items} label={`Lançamentos da conta final ${accountFinal(selectedAccount.id)}`} />
                {moreError && (
                  <div className="load-more">
                    <div className="callout" role="alert">
                      <p className="section-label">
                        {moreError.action === 'retry' && /conex/i.test(moreError.message) ? 'Sem conexão' : 'Erro'}
                      </p>
                      <p>{moreError.message}</p>
                      <button
                        type="button"
                        className="btn btn-secondary state-action"
                        onClick={() => void loadMore()}
                        disabled={loadingMore}
                      >
                        Tentar novamente
                      </button>
                    </div>
                  </div>
                )}
                {nextCursor && !moreError && (
                  <div className="load-more">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void loadMore()}
                      disabled={loadingMore}
                    >
                      {loadingMore ? 'Carregando...' : 'Carregar mais'}
                    </button>
                  </div>
                )}
                <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}

import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react'
import { api, type Account, type AccountKey, type KeyType } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import { keyTypeLabel, validateEmailKey, validatePhoneKey } from '../lib/keys.ts'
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

  const [keysAccountId, setKeysAccountId] = useState('')
  const [keys, setKeys] = useState<AccountKey[]>([])
  const [keysLoading, setKeysLoading] = useState(false)
  const [keysError, setKeysError] = useState<MappedError | null>(null)
  const [keyType, setKeyType] = useState<KeyType>('EMAIL')
  const [keyValue, setKeyValue] = useState('')
  const [keyFieldError, setKeyFieldError] = useState('')
  const [keyFormError, setKeyFormError] = useState<MappedError | null>(null)
  const [keyFeedback, setKeyFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [registeringKey, setRegisteringKey] = useState(false)
  const [copiedKey, setCopiedKey] = useState('')

  const mounted = useRef(true)
  const keyRequest = useRef(0)
  const keysAccountRef = useRef(keysAccountId)
  const keyInputRef = useRef<HTMLInputElement>(null)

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
      setKeysAccountId(previous => {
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

  const loadKeys = useCallback(async (accountId: string) => {
    const requestId = ++keyRequest.current
    setKeysLoading(true)
    setKeysError(null)
    try {
      const result = await api.getKeys(accountId)
      if (!mounted.current || requestId !== keyRequest.current) return
      setKeys(result.items)
    } catch (err: unknown) {
      if (!mounted.current || requestId !== keyRequest.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setKeys([])
      setKeysError(mapped ?? { message: 'Não foi possível carregar as chaves.', action: 'generic' })
      if (mapped?.message === 'Conta não disponível.') void loadAccounts()
    } finally {
      if (mounted.current && requestId === keyRequest.current) setKeysLoading(false)
    }
  }, [onAuthError, loadAccounts])

  useEffect(() => {
    keysAccountRef.current = keysAccountId
    if (!keysAccountId) {
      setKeys([])
      return
    }
    setKeys([])
    setKeyValue('')
    setKeyFieldError('')
    setKeyFormError(null)
    setKeyFeedback(null)
    setCopiedKey('')
    void loadKeys(keysAccountId)
  }, [keysAccountId, loadKeys])

  async function handleCreate() {
    if (creating || loading || error) return
    setCreating(true)
    setCreateError(null)
    setFeedback(null)
    setCopiedId('')
    try {
      const created = await api.createAccount()
      if (!mounted.current) return
      setAccounts(previous => previous.some(account => account.id === created.id) ? previous : [...previous, created])
      setKeysAccountId(previous => previous || created.id)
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

  async function registerKey() {
    if (!keysAccountId || registeringKey) return
    const accountId = keysAccountId
    setKeyFormError(null)
    setKeyFeedback(null)
    setCopiedKey('')

    let submitKey = ''
    if (keyType !== 'RANDOM') {
      const validation = keyType === 'EMAIL' ? validateEmailKey(keyValue) : validatePhoneKey(keyValue)
      if (!validation.ok) {
        setKeyFieldError(validation.message)
        keyInputRef.current?.focus()
        return
      }
      submitKey = validation.normalized
    }
    setKeyFieldError('')

    setRegisteringKey(true)
    try {
      if (keyType === 'RANDOM') await api.createRandomKey(accountId)
      else await api.createKey(accountId, keyType, submitKey)
      if (!mounted.current || keysAccountRef.current !== accountId) return
      setKeyValue('')
      setKeyFeedback({ kind: 'ok', text: 'Chave cadastrada.' })
      await loadKeys(accountId)
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      if (keysAccountRef.current !== accountId) return
      if (mapped?.message === 'Chave já cadastrada.') {
        setKeyFieldError('Chave já cadastrada. Informe outra chave.')
        keyInputRef.current?.focus()
        keyInputRef.current?.select()
        return
      }
      if (mapped?.message === 'Conta não disponível.') {
        setKeyFormError(mapped)
        void loadAccounts()
        return
      }
      setKeyFormError(mapped ?? { message: 'Não foi possível cadastrar a chave.', action: 'generic' })
    } finally {
      if (mounted.current) setRegisteringKey(false)
    }
  }

  function handleKeySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void registerKey()
  }

  async function copyKey(key: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(key)
      setCopiedKey(key)
      setKeyFeedback({ kind: 'ok', text: 'Chave copiada.' })
    } catch {
      setCopiedKey('')
      setKeyFeedback({ kind: 'error', text: 'Não foi possível copiar. Selecione a chave e copie manualmente.' })
    }
  }

  const selectedKeysAccount = accounts.find(account => account.id === keysAccountId) ?? null

  return (
    <section id="contas" className="screen" aria-labelledby="contas-title">
      <AppHeader current="accounts" onLogout={onLogout} />
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1 id="contas-title" className="page-title">Contas e chaves</h1>
            <p className="page-sub">Crie contas, cadastre chaves e copie o ID da conta para o depósito de teste.</p>
          </div>
        </div>

        <section className="panel accounts-panel" aria-labelledby="accounts-title">
          <div className="section-head">
            <h2 id="accounts-title">Suas contas</h2>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleCreate()}
              disabled={creating || loading || Boolean(error)}
            >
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

        {!loading && !error && selectedKeysAccount && (
          <section className="panel keys-panel" aria-labelledby="keys-title">
            <div className="section-head">
              <h2 id="keys-title">Chaves</h2>
              {accounts.length > 1 && (
                <div className="account-picker keys-picker">
                  <label htmlFor="keys-account-select">Conta das chaves</label>
                  <select
                    id="keys-account-select"
                    name="keysAccount"
                    value={keysAccountId}
                    onChange={(event) => setKeysAccountId(event.target.value)}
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
            <p className="field-hint keys-account-note">
              Chaves da conta final {accountFinal(selectedKeysAccount.id)}. Cadastre uma chave para receber transferências.
            </p>

            <form className="form-stack key-form" onSubmit={handleKeySubmit} noValidate>
              <div className="field">
                <label htmlFor="key-type">Tipo de chave</label>
                <select
                  id="key-type"
                  name="keyType"
                  value={keyType}
                  onChange={(event) => {
                    setKeyType(event.target.value as KeyType)
                    setKeyFieldError('')
                    setKeyFormError(null)
                    setKeyFeedback(null)
                  }}
                >
                  <option value="EMAIL">E-mail</option>
                  <option value="PHONE">Telefone</option>
                  <option value="RANDOM">Aleatória</option>
                </select>
              </div>

              {keyType !== 'RANDOM' && (
                <div className="field">
                  <label htmlFor="key-value">{keyType === 'EMAIL' ? 'E-mail' : 'Telefone'}</label>
                  <input
                    ref={keyInputRef}
                    id="key-value"
                    name="key"
                    type="text"
                    value={keyValue}
                    onChange={(event) => {
                      setKeyValue(event.target.value)
                      if (keyFieldError) setKeyFieldError('')
                    }}
                    inputMode={keyType === 'EMAIL' ? 'email' : 'tel'}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={keyType === 'EMAIL' ? 'nome@example.invalid' : '+000 (11) 9876-5432'}
                    aria-invalid={keyFieldError ? true : undefined}
                    aria-describedby={`key-hint${keyFieldError ? ' key-error' : ''}`}
                  />
                  <p id="key-hint" className="field-hint">
                    {keyType === 'EMAIL'
                      ? 'Use um endereço terminado em @example.invalid.'
                      : 'Use +000 seguido de 10 dígitos, com ou sem espaços, parênteses ou hífen.'}
                  </p>
                </div>
              )}

              {keyType === 'RANDOM' && (
                <p className="field-hint">A chave aleatória é gerada pelo servidor.</p>
              )}

              {keyFieldError && (
                <p id="key-error" className="field-error" role="alert">{keyFieldError}</p>
              )}

              {keyFormError && (
                <div className="callout" role="alert">
                  <p className="section-label">
                    {keyFormError.action === 'retry' && /conex/i.test(keyFormError.message) ? 'Sem conexão' : 'Erro'}
                  </p>
                  <p>{keyFormError.message}</p>
                  {keyFormError.action === 'retry' && (
                    <button
                      type="button"
                      className="btn btn-secondary state-action"
                      onClick={() => void registerKey()}
                      disabled={registeringKey}
                    >
                      Tentar novamente
                    </button>
                  )}
                </div>
              )}

              {keyFeedback && (
                <p
                  className={keyFeedback.kind === 'error' ? 'state-note state-note--error' : 'state-note'}
                  role={keyFeedback.kind === 'error' ? 'alert' : 'status'}
                >
                  {keyFeedback.text}
                </p>
              )}

              <button type="submit" className="btn btn-primary" disabled={registeringKey}>
                {registeringKey
                  ? (keyType === 'RANDOM' ? 'Gerando...' : 'Cadastrando...')
                  : (keyType === 'RANDOM' ? 'Gerar chave' : 'Cadastrar chave')}
              </button>
            </form>

            {keysLoading && <p className="state-note" role="status">Carregando chaves...</p>}

            {!keysLoading && keysError && (
              <div className="callout" role="alert">
                <p className="section-label">{keysError.action === 'retry' && /conex/i.test(keysError.message) ? 'Sem conexão' : 'Erro'}</p>
                <p>{keysError.message}</p>
                <button type="button" className="btn btn-secondary state-action" onClick={() => void loadKeys(keysAccountId)}>
                  Tentar novamente
                </button>
              </div>
            )}

            {!keysLoading && !keysError && keys.length === 0 && (
              <div className="empty-state state-compact" role="status">
                <h3>Nenhuma chave cadastrada</h3>
                <p>Cadastre uma chave de e-mail, telefone ou gere uma aleatória para esta conta.</p>
              </div>
            )}

            {!keysLoading && !keysError && keys.length > 0 && (
              <ul className="key-list" aria-label={`Chaves da conta final ${accountFinal(keysAccountId)}`}>
                {keys.map(item => (
                  <li key={item.key} className="key-card">
                    <div className="account-main">
                      <p className="account-label">{keyTypeLabel(item.type)}</p>
                      <code className="key key-value">{item.key}</code>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Copiar chave ${keyTypeLabel(item.type)} ${item.key}`}
                      onClick={() => void copyKey(item.key)}
                    >
                      {copiedKey === item.key ? 'Copiado' : 'Copiar chave'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </section>
  )
}

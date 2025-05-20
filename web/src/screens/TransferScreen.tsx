import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react'
import { api, type Account } from '../lib/api.ts'
import { formatAmount, parseAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import { formatStatementDate } from '../lib/statement.ts'
import {
  buildTransferPayload,
  prepareDescription,
  sanitizeDescription,
  transferErrorField,
  validateTransferKey,
} from '../lib/transfer.ts'
import type { MappedError } from '../lib/errors.ts'
import { AppHeader } from '../components/AppHeader.tsx'

interface TransferScreenProps {
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

type Step = 'form' | 'confirm' | 'receipt'
type FieldName = 'key' | 'amount' | 'description'

interface TransferDraft {
  accountId: string
  typedKey: string
  normalizedKey: string
  amountCents: number
  description: string
}

interface TransferReceipt {
  id: string
  type: string
  amountCents: number
  createdAt: string
}

interface CompletedTransfer {
  receipt: TransferReceipt
  draft: TransferDraft
}

function errorTitle(error: MappedError): string {
  return error.action === 'retry' && /conex/i.test(error.message) ? 'Sem conexão' : 'Erro'
}

const DESTINATION_BLOCKED = 'A operação não pode ser feita com essa conta de destino.'

export function TransferScreen({ onLogout, onAuthError }: TransferScreenProps) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<MappedError | null>(null)
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const [step, setStep] = useState<Step>('form')
  const [keyInput, setKeyInput] = useState('')
  const [amountInput, setAmountInput] = useState('')
  const [descriptionInput, setDescriptionInput] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [generalError, setGeneralError] = useState<MappedError | null>(null)
  const [draft, setDraft] = useState<TransferDraft | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [sending, setSending] = useState(false)
  const [completed, setCompleted] = useState<CompletedTransfer | null>(null)
  const [pendingFocus, setPendingFocus] = useState<FieldName | ''>('')

  const mounted = useRef(true)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const keyRef = useRef<HTMLInputElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    titleRef.current?.focus()
  }, [step])

  useEffect(() => {
    if (!pendingFocus) return
    if (pendingFocus === 'key') keyRef.current?.focus()
    else if (pendingFocus === 'amount') amountRef.current?.focus()
    else descriptionRef.current?.focus()
    setPendingFocus('')
  }, [pendingFocus, step])

  const loadAccounts = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await api.getAccounts()
      if (!mounted.current) return
      setAccounts(result.items)
      setSelectedAccountId(previous => {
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
      setLoadError(mapped ?? { message: 'Não foi possível carregar as contas.', action: 'generic' })
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [onAuthError])

  useEffect(() => {
    void loadAccounts()
  }, [loadAccounts])

  const selectedAccount = accounts.find(account => account.id === selectedAccountId) ?? null
  const selectedIndex = accounts.findIndex(account => account.id === selectedAccountId)
  const blocked = selectedAccount?.status === 'BLOCKED'

  function clearFieldError(field: FieldName) {
    setFieldErrors(previous => {
      if (!previous[field]) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending || blocked || !selectedAccount) return
    setGeneralError(null)
    const errors: Partial<Record<FieldName, string>> = {}
    let first: FieldName | '' = ''

    const keyCheck = validateTransferKey(keyInput)
    if (!keyCheck.ok) {
      errors.key = keyCheck.message
      first = 'key'
    }
    const amountCheck = parseAmount(amountInput)
    if (amountCheck.error) {
      errors.amount = amountCheck.error
      first ||= 'amount'
    }
    const descriptionCheck = prepareDescription(descriptionInput)
    if (descriptionCheck.error) {
      errors.description = descriptionCheck.error
      first ||= 'description'
    }

    setFieldErrors(errors)
    if (first || !keyCheck.ok || amountCheck.error) {
      setPendingFocus(first)
      return
    }

    setDraft({
      accountId: selectedAccount.id,
      typedKey: keyInput.trim(),
      normalizedKey: keyCheck.normalized,
      amountCents: amountCheck.cents,
      description: descriptionCheck.value,
    })
    setIdempotencyKey(crypto.randomUUID())
    setStep('confirm')
  }

  function backToForm() {
    if (sending) return
    setStep('form')
    setDraft(null)
    setIdempotencyKey('')
    setGeneralError(null)
  }

  async function handleAccountBlocked(draftValue: TransferDraft, mapped: MappedError) {
    try {
      const result = await api.getAccounts()
      if (!mounted.current) return
      setAccounts(result.items)
      const source = result.items.find(account => account.id === draftValue.accountId)
      if (!source) {
        setGeneralError({ message: 'Conta não disponível.', action: 'generic' })
        setStep('form')
        setDraft(null)
        setIdempotencyKey('')
        return
      }
      if (source.status === 'BLOCKED') {
        setSelectedAccountId(source.id)
        setStep('form')
        setDraft(null)
        setIdempotencyKey('')
        setGeneralError(null)
        return
      }
      setFieldErrors({ key: DESTINATION_BLOCKED })
      setStep('form')
      setDraft(null)
      setIdempotencyKey('')
      setPendingFocus('key')
    } catch (err: unknown) {
      if (!mounted.current) return
      const mappedReload = err as MappedError
      if (mappedReload?.action === 'login') {
        onAuthError(mappedReload)
        return
      }
      setGeneralError(mapped)
    }
  }

  async function sendTransfer() {
    if (!draft || sending || !idempotencyKey) return
    setSending(true)
    setGeneralError(null)
    try {
      const payload = buildTransferPayload(draft.accountId, draft.normalizedKey, draft.amountCents, draft.description)
      const receipt = await api.transfer(idempotencyKey, payload)
      if (!mounted.current) return
      setCompleted({ receipt, draft })
      setIdempotencyKey('')
      setStep('receipt')
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      if (mapped?.type === 'urn:dobra:problem:account-blocked') {
        await handleAccountBlocked(draft, mapped)
        return
      }
      const field = transferErrorField(mapped)
      if (field) {
        setFieldErrors({ [field]: mapped.message })
        setStep('form')
        setDraft(null)
        setIdempotencyKey('')
        setPendingFocus(field)
        return
      }
      if (mapped?.type === 'urn:dobra:problem:account-not-found' || mapped?.message === 'Conta não disponível.') {
        setStep('form')
        setDraft(null)
        setIdempotencyKey('')
        setGeneralError(mapped)
        void loadAccounts()
        return
      }
      setGeneralError(mapped ?? { message: 'Não foi possível transferir.', action: 'generic' })
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  function startAnother() {
    setStep('form')
    setCompleted(null)
    setDraft(null)
    setIdempotencyKey('')
    setFieldErrors({})
    setGeneralError(null)
    setKeyInput('')
    setAmountInput('')
    setDescriptionInput('')
    setPendingFocus('key')
  }

  const descriptionCount = descriptionInput.length

  return (
    <section id="transferir" className="screen" aria-labelledby="transfer-title">
      <AppHeader current="transfer" onLogout={onLogout} />
      <div className="wrap">
        {loading && (
          <>
            <h1 id="transfer-title" className="page-title">Transferir</h1>
            <p className="state-note" role="status">Carregando contas...</p>
          </>
        )}

        {!loading && loadError && (
          <>
            <h1 id="transfer-title" className="page-title">Transferir</h1>
            <div className="callout" role="alert">
              <p className="section-label">{errorTitle(loadError)}</p>
              <p>{loadError.message}</p>
              <button type="button" className="btn btn-secondary state-action" onClick={() => void loadAccounts()}>
                Tentar novamente
              </button>
            </div>
          </>
        )}

        {!loading && !loadError && accounts.length === 0 && (
          <>
            <h1 id="transfer-title" className="page-title">Transferir</h1>
            <div className="empty-state" role="status">
              <h2>Nenhuma conta ainda</h2>
              <p>Este cliente não tem contas. Crie a primeira para transferir.</p>
              <a className="btn btn-primary" href="#/accounts">Criar conta</a>
            </div>
          </>
        )}

        {!loading && !loadError && selectedAccount && step === 'form' && (
          <>
            <div className="page-head">
              <div>
                <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="page-title">Transferir</h1>
                <p className="page-sub">Envie para uma chave fictícia. Você confere os dados antes de confirmar.</p>
              </div>
            </div>

            {blocked && (
              <div className="callout" role="alert">
                <p className="section-label">Conta bloqueada</p>
                <p>Não é possível transferir com esta conta. Escolha outra conta ativa, se houver.</p>
              </div>
            )}

            <div className="panel transfer-form">
              <form className="form-stack" noValidate onSubmit={handleSubmit}>
                {generalError && (
                  <div className="callout" role="alert">
                    <p className="section-label">{errorTitle(generalError)}</p>
                    <p>{generalError.message}</p>
                  </div>
                )}

                {accounts.length > 1 ? (
                  <div className="field">
                    <label htmlFor="transfer-account">Conta de origem</label>
                    <select
                      id="transfer-account"
                      name="account"
                      value={selectedAccountId}
                      onChange={(event) => {
                        setSelectedAccountId(event.target.value)
                        setFieldErrors({})
                        setGeneralError(null)
                      }}
                      disabled={sending}
                    >
                      {accounts.map((account, index) => (
                        <option key={account.id} value={account.id}>
                          Conta {index + 1} · final {accountFinal(account.id)} · {accountStatusLabel(account.status)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <p className="field-hint">Conta de origem: final {accountFinal(selectedAccount.id)}.</p>
                )}

                <p className="field-hint">
                  Saldo disponível: <strong>{formatAmount(selectedAccount.balanceCents)}</strong> · Limite diário: <strong>{formatAmount(selectedAccount.dailyLimitCents)}</strong>
                </p>

                <div className="field">
                  <label htmlFor="transfer-key">Chave de destino</label>
                  <input
                    ref={keyRef}
                    id="transfer-key"
                    name="key"
                    type="text"
                    value={keyInput}
                    onChange={(event) => {
                      setKeyInput(event.target.value)
                      clearFieldError('key')
                      setGeneralError(null)
                    }}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="nome@example.invalid, +000 (11) 9876-5432 ou chave aleatória"
                    disabled={blocked || sending}
                    aria-invalid={fieldErrors.key ? true : undefined}
                    aria-describedby={`transfer-key-hint${fieldErrors.key ? ' transfer-key-error' : ''}`}
                  />
                  <p id="transfer-key-hint" className="field-hint">
                    E-mail terminado em @example.invalid, telefone +000 com 10 dígitos ou chave aleatória (UUID).
                  </p>
                  {fieldErrors.key && (
                    <p id="transfer-key-error" className="field-error" role="alert">{fieldErrors.key}</p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="transfer-amount">Valor (R$)</label>
                  <input
                    ref={amountRef}
                    id="transfer-amount"
                    name="amount"
                    type="text"
                    inputMode="decimal"
                    value={amountInput}
                    onChange={(event) => {
                      setAmountInput(event.target.value)
                      clearFieldError('amount')
                      setGeneralError(null)
                    }}
                    autoComplete="off"
                    placeholder="0,00"
                    disabled={blocked || sending}
                    aria-invalid={fieldErrors.amount ? true : undefined}
                    aria-describedby={`transfer-amount-hint${fieldErrors.amount ? ' transfer-amount-error' : ''}`}
                  />
                  <p id="transfer-amount-hint" className="field-hint">Use vírgula para os centavos, por exemplo 25,90.</p>
                  {fieldErrors.amount && (
                    <p id="transfer-amount-error" className="field-error" role="alert">{fieldErrors.amount}</p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="transfer-description">Descrição (opcional)</label>
                  <input
                    ref={descriptionRef}
                    id="transfer-description"
                    name="description"
                    type="text"
                    value={descriptionInput}
                    onChange={(event) => {
                      setDescriptionInput(sanitizeDescription(event.target.value))
                      clearFieldError('description')
                      setGeneralError(null)
                    }}
                    autoComplete="off"
                    maxLength={140}
                    disabled={blocked || sending}
                    aria-invalid={fieldErrors.description ? true : undefined}
                    aria-describedby={`transfer-description-hint${fieldErrors.description ? ' transfer-description-error' : ''}`}
                  />
                  <p id="transfer-description-hint" className="field-hint field-hint-row">
                    <span>Até 140 caracteres.</span>
                    <span aria-hidden="true">{descriptionCount}/140</span>
                  </p>
                  {fieldErrors.description && (
                    <p id="transfer-description-error" className="field-error" role="alert">{fieldErrors.description}</p>
                  )}
                </div>

                <button type="submit" className="btn btn-primary" disabled={blocked || sending}>
                  Continuar
                </button>
              </form>
            </div>
          </>
        )}

        {!loading && !loadError && selectedAccount && step === 'confirm' && draft && (
          <>
            <button type="button" className="text-link back-link" onClick={backToForm} disabled={sending}>
              ← Voltar e editar
            </button>
            <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="confirm-title">Confirmar transferência</h1>
            <p className="lead confirm-lead">
              Confira os dados antes de enviar. O titular da chave só é conhecido depois da transferência.
            </p>

            <div className="confirm-layout">
              <section className="ticket" aria-label="Resumo da transferência">
                <div className="ticket-top">Resumo da transferência</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    <div className="summary-row">
                      <dt>De</dt>
                      <dd>Conta {selectedIndex >= 0 ? selectedIndex + 1 : ''} · final {accountFinal(draft.accountId)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Para</dt>
                      <dd><span className="key">{draft.typedKey}</span></dd>
                    </div>
                    <div className="summary-row summary-row--value">
                      <dt>Valor</dt>
                      <dd>{formatAmount(draft.amountCents)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Descrição</dt>
                      <dd>{draft.description || 'Sem descrição'}</dd>
                    </div>
                  </dl>
                </div>
              </section>

              <aside className="confirm-side" aria-label="Confirmação">
                <div className="callout">
                  <p className="section-label">Antes de enviar</p>
                  <p>Não é possível mostrar o titular da chave. A chave exibida é exatamente a que você digitou; o destino só será validado no envio.</p>
                </div>
                {generalError && (
                  <div className="callout" role="alert">
                    <p className="section-label">{errorTitle(generalError)}</p>
                    <p>{generalError.message}</p>
                    {generalError.action === 'statement' && (
                      <p><a href="#/statement">Conferir extrato</a></p>
                    )}
                  </div>
                )}
                <div className="action-card">
                  <button type="button" className="btn btn-primary" onClick={() => void sendTransfer()} disabled={sending}>
                    {sending ? 'Enviando...' : 'Confirmar transferência'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={backToForm} disabled={sending}>
                    Voltar e editar
                  </button>
                </div>
              </aside>
            </div>
          </>
        )}

        {!loading && !loadError && selectedAccount && step === 'receipt' && completed && (
          <>
            <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="confirm-title">Transferência concluída</h1>
            <p className="success-note" role="status">
              Transferência concluída. O recibo abaixo confirma o envio.
            </p>
            <div className="confirm-layout" style={{ marginTop: '24px' }}>
              <section className="ticket" aria-label="Recibo da transferência">
                <div className="ticket-top">Recibo</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    <div className="summary-row">
                      <dt>Tipo</dt>
                      <dd>Transferência</dd>
                    </div>
                    <div className="summary-row summary-row--value">
                      <dt>Valor</dt>
                      <dd>{formatAmount(completed.receipt.amountCents)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>De</dt>
                      <dd>Conta final {accountFinal(completed.draft.accountId)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Para</dt>
                      <dd><span className="key">{completed.draft.typedKey}</span></dd>
                    </div>
                    <div className="summary-row">
                      <dt>Descrição</dt>
                      <dd>{completed.draft.description || 'Sem descrição'}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Data</dt>
                      <dd>{formatStatementDate(completed.receipt.createdAt)} (America/Sao_Paulo)</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Identificador</dt>
                      <dd><span className="key">{completed.receipt.id}</span></dd>
                    </div>
                  </dl>
                </div>
              </section>

              <aside className="confirm-side" aria-label="Próximos passos">
                <div className="action-card">
                  <button type="button" className="btn btn-primary" onClick={startAnother}>
                    Fazer outra transferência
                  </button>
                  <a className="btn btn-secondary" href="#/statement">Ver extrato</a>
                  <a className="btn btn-secondary" href="#/home">Voltar ao início</a>
                </div>
              </aside>
            </div>
          </>
        )}
      </div>
    </section>
  )
}

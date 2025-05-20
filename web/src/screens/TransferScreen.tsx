import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react'
import { api, type Account } from '../lib/api.ts'
import { formatAmount, parseAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import { formatStatementDate } from '../lib/statement.ts'
import { getClientId } from '../lib/auth.ts'
import {
  classifyPaymentError,
  discardPending,
  getSessionStorage,
  keyForRequest,
  readPending,
  savePending,
  type KeyCycleState,
  type PaymentRequest,
  type PendingOperation,
  type PendingTransfer,
} from '../lib/idempotency.ts'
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

interface CompletedPayment {
  receipt: TransferReceipt
  kind: PendingOperation['kind']
  accountId: string
  transferId?: string
  typedKey?: string
  description?: string
}

interface PendingNotice {
  tone: 'unknown' | 'rate-limit'
  message: string
}

const DESTINATION_BLOCKED = 'A operação não pode ser feita com essa conta de destino.'
const DISCARD_WARNING = 'Antes de descartar, confira o extrato. Um novo envio pode duplicar o pagamento.'

function errorTitle(error: MappedError): string {
  return error.action === 'retry' && /conex/i.test(error.message) ? 'Sem conexão' : 'Erro'
}

function amountInputFromCents(cents: number): string {
  const reais = Math.floor(cents / 100)
  const centavos = cents % 100
  return `${reais},${centavos.toString().padStart(2, '0')}`
}

function kindLabel(kind: PendingOperation['kind']): string {
  if (kind === 'transfer') return 'Transferência'
  if (kind === 'refund') return 'Devolução'
  return 'Depósito de teste'
}

function executePayment(pending: PendingOperation): Promise<TransferReceipt> {
  if (pending.kind === 'transfer') return api.transfer(pending.idempotencyKey, pending.body)
  if (pending.kind === 'refund') return api.refund(pending.idempotencyKey, pending.transferId, pending.body.amountCents)
  return api.testDeposit(pending.idempotencyKey, pending.body)
}

function draftFromPending(pending: PendingTransfer): TransferDraft {
  return {
    accountId: pending.body.fromAccountId,
    typedKey: pending.body.toKey,
    normalizedKey: pending.body.toKey,
    amountCents: pending.body.amountCents,
    description: pending.body.description ?? '',
  }
}

function loadInitialPending(): PendingOperation | null {
  const clientId = getClientId()
  const storage = getSessionStorage()
  if (!clientId || !storage) return null
  return readPending(storage, clientId)
}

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
  const [keyState, setKeyState] = useState<KeyCycleState | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [sending, setSending] = useState(false)
  const [completed, setCompleted] = useState<CompletedPayment | null>(null)
  const [pendingFocus, setPendingFocus] = useState<FieldName | ''>('')
  const [pending, setPending] = useState<PendingOperation | null>(() => loadInitialPending())
  const [pendingNotice, setPendingNotice] = useState<PendingNotice | null>(null)
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)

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
  }, [step, pending, completed])

  useEffect(() => {
    if (!pendingFocus) return
    if (pendingFocus === 'key') keyRef.current?.focus()
    else if (pendingFocus === 'amount') amountRef.current?.focus()
    else descriptionRef.current?.focus()
    setPendingFocus('')
  }, [pendingFocus, step, pending])

  useEffect(() => {
    if (cooldownSeconds <= 0) return
    const timer = setInterval(() => {
      setCooldownSeconds(previous => (previous > 0 ? previous - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownSeconds > 0])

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
  const blocked = selectedAccount?.status === 'BLOCKED' || cooldownSeconds > 0

  function persistPending(operation: PendingOperation): void {
    const clientId = getClientId()
    const storage = getSessionStorage()
    if (!clientId || !storage) return
    savePending(storage, clientId, operation)
  }

  function clearStoredPending(): void {
    const clientId = getClientId()
    const storage = getSessionStorage()
    if (!clientId || !storage) return
    discardPending(storage, clientId)
  }

  function clearFieldError(field: FieldName) {
    setFieldErrors(previous => {
      if (!previous[field]) return previous
      const next = { ...previous }
      delete next[field]
      return next
    })
  }

  function fillFormFromDraft(value: TransferDraft) {
    setKeyInput(value.typedKey)
    setAmountInput(amountInputFromCents(value.amountCents))
    setDescriptionInput(value.description)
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

    const payload = buildTransferPayload(selectedAccount.id, keyCheck.normalized, amountCheck.cents, descriptionCheck.value)
    const request: PaymentRequest = { kind: 'transfer', body: payload }
    const cycle = keyForRequest(keyState, request)
    setKeyState(cycle)
    setIdempotencyKey(cycle.idempotencyKey)
    setDraft({
      accountId: selectedAccount.id,
      typedKey: keyInput.trim(),
      normalizedKey: keyCheck.normalized,
      amountCents: amountCheck.cents,
      description: descriptionCheck.value,
    })
    setStep('confirm')
  }

  function backToForm() {
    if (sending) return
    setStep('form')
    setDraft(null)
    setIdempotencyKey('')
    setGeneralError(null)
  }

  async function handleAccountBlocked(draftValue: TransferDraft, _mapped: MappedError) {
    try {
      const result = await api.getAccounts()
      if (!mounted.current) return
      setAccounts(result.items)
      const source = result.items.find(account => account.id === draftValue.accountId)
      if (!source) {
        setStep('form')
        setDraft(null)
        setGeneralError({ message: 'Conta não disponível.', action: 'generic' })
        return
      }
      if (source.status === 'BLOCKED') {
        setSelectedAccountId(source.id)
        setStep('form')
        setDraft(null)
        setGeneralError(null)
        return
      }
      setFieldErrors({ key: DESTINATION_BLOCKED })
      setStep('form')
      setDraft(null)
      setPendingFocus('key')
    } catch (err: unknown) {
      if (!mounted.current) return
      const mappedReload = err as MappedError
      if (mappedReload?.action === 'login') {
        onAuthError(mappedReload)
        return
      }
      setStep('form')
      setGeneralError(mappedReload)
    }
  }

  async function submitPayment(operation: PendingOperation, displayDraft: TransferDraft | null, fromPending: boolean) {
    if (sending) return
    setSending(true)
    setGeneralError(null)
    setDiscardPrompt(false)
    if (!fromPending) setPendingNotice(null)
    persistPending(operation)
    try {
      const receipt = await executePayment(operation)
      if (!mounted.current) return
      clearStoredPending()
      setPending(null)
      setPendingNotice(null)
      setIdempotencyKey('')
      setKeyState(null)
      setFieldErrors({})
      const accountId = operation.kind === 'transfer'
        ? operation.body.fromAccountId
        : operation.kind === 'test-deposit'
          ? operation.body.accountId
          : operation.transferId
      setCompleted({
        receipt,
        kind: operation.kind,
        accountId,
        ...(operation.kind === 'transfer' ? {
          typedKey: displayDraft?.typedKey ?? operation.body.toKey,
          description: operation.body.description ?? '',
        } : {}),
      })
      setStep('receipt')
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      const classification = classifyPaymentError(mapped)

      if (classification === 'keep-pending-login') {
        setPending(operation)
        if (displayDraft) setDraft(displayDraft)
        onAuthError(mapped)
        return
      }

      if (classification === 'retry-same-key') {
        setPending(operation)
        setPendingNotice({
          tone: 'unknown',
          message: mappingForUnknown(mapped),
        })
        setStep('form')
        setIdempotencyKey('')
        return
      }

      if (classification === 'wait-rate-limit') {
        if (mapped?.retryAfter) setCooldownSeconds(mapped.retryAfter)
        if (fromPending) {
          setPendingNotice({ tone: 'rate-limit', message: mapped?.message ?? 'Limite de requisições excedido.' })
          return
        }
        clearStoredPending()
        setGeneralError(mapped)
        return
      }

      clearStoredPending()
      setPending(null)
      setPendingNotice(null)
      setIdempotencyKey('')
      setKeyState(null)
      setDiscardPrompt(false)

      if (classification === 'discard-and-check-statement') {
        const nextDraft = displayDraft ?? (operation.kind === 'transfer' ? draftFromPending(operation) : null)
        if (nextDraft && !displayDraft) fillFormFromDraft(nextDraft)
        setDraft(null)
        setStep('form')
        setGeneralError(mapped)
        void loadAccounts()
        return
      }

      if (mapped?.action === 'login' || mapped?.type === 'urn:dobra:problem:forbidden') {
        onAuthError(mapped)
        return
      }

      const failedDraft = displayDraft ?? (operation.kind === 'transfer' ? draftFromPending(operation) : null)
      if (!displayDraft && failedDraft) fillFormFromDraft(failedDraft)
      setDraft(null)

      if (mapped?.type === 'urn:dobra:problem:account-blocked' && failedDraft) {
        await handleAccountBlocked(failedDraft, mapped)
        return
      }

      if (
        mapped?.type === 'urn:dobra:problem:account-not-found'
        || mapped?.type === 'urn:dobra:problem:transfer-not-found'
      ) {
        setStep('form')
        setGeneralError(mapped)
        void loadAccounts()
        return
      }

      const field = transferErrorField(mapped)
      if (field) {
        setFieldErrors({ [field]: mapped.message })
        setStep('form')
        setPendingFocus(field)
        return
      }

      setStep('form')
      setGeneralError(mapped ?? { message: 'Não foi possível transferir.', action: 'generic' })
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  function mappingForUnknown(error: MappedError | null | undefined): string {
    if (error?.kind === 'timeout') return 'Tempo esgotado. A operação pode ter sido concluída.'
    if (error?.kind === 'network') return 'Sem conexão. A operação pode ter sido concluída.'
    const message = error?.message ?? 'Não foi possível confirmar o resultado.'
    return `${message} A operação pode ter sido concluída.`
  }

  async function sendTransfer() {
    if (!draft || sending || !idempotencyKey || cooldownSeconds > 0) return
    const payload = buildTransferPayload(draft.accountId, draft.normalizedKey, draft.amountCents, draft.description)
    const operation: PendingTransfer = { kind: 'transfer', idempotencyKey, body: payload }
    await submitPayment(operation, draft, false)
  }

  async function retryPending() {
    if (!pending || sending || cooldownSeconds > 0) return
    const displayDraft = pending.kind === 'transfer' && draft
      && draft.accountId === pending.body.fromAccountId
      && draft.normalizedKey === pending.body.toKey
      && draft.amountCents === pending.body.amountCents
      && draft.description === (pending.body.description ?? '')
      ? draft
      : null
    await submitPayment(pending, displayDraft, true)
  }

  function confirmDiscard() {
    if (sending) return
    clearStoredPending()
    setPending(null)
    setPendingNotice(null)
    setDiscardPrompt(false)
    setDraft(null)
    setIdempotencyKey('')
    setKeyState(null)
    setFieldErrors({})
    setGeneralError(null)
    setStep('form')
    setPendingFocus('key')
  }

  function startAnother() {
    setStep('form')
    setCompleted(null)
    setDraft(null)
    setIdempotencyKey('')
    setKeyState(null)
    setFieldErrors({})
    setGeneralError(null)
    setPendingNotice(null)
    setDiscardPrompt(false)
    setKeyInput('')
    setAmountInput('')
    setDescriptionInput('')
    setPendingFocus('key')
  }

  const descriptionCount = descriptionInput.length

  function pendingSummary(operation: PendingOperation) {
    if (operation.kind === 'transfer') {
      return (
        <>
          <div className="summary-row">
            <dt>Tipo</dt>
            <dd>Transferência</dd>
          </div>
          <div className="summary-row">
            <dt>De</dt>
            <dd>Conta final {accountFinal(operation.body.fromAccountId)}</dd>
          </div>
          <div className="summary-row">
            <dt>Para</dt>
            <dd><span className="key">{operation.body.toKey}</span></dd>
          </div>
          <div className="summary-row summary-row--value">
            <dt>Valor</dt>
            <dd>{formatAmount(operation.body.amountCents)}</dd>
          </div>
          <div className="summary-row">
            <dt>Descrição</dt>
            <dd>{operation.body.description || 'Sem descrição'}</dd>
          </div>
        </>
      )
    }
    if (operation.kind === 'refund') {
      return (
        <>
          <div className="summary-row">
            <dt>Tipo</dt>
            <dd>Devolução</dd>
          </div>
          <div className="summary-row">
            <dt>Transferência</dt>
            <dd><span className="key">{operation.transferId}</span></dd>
          </div>
          <div className="summary-row summary-row--value">
            <dt>Valor</dt>
            <dd>{formatAmount(operation.body.amountCents)}</dd>
          </div>
        </>
      )
    }
    return (
      <>
        <div className="summary-row">
          <dt>Tipo</dt>
          <dd>Depósito de teste</dd>
        </div>
        <div className="summary-row">
          <dt>Conta</dt>
          <dd>Conta final {accountFinal(operation.body.accountId)}</dd>
        </div>
        <div className="summary-row summary-row--value">
          <dt>Valor</dt>
          <dd>{formatAmount(operation.body.amountCents)}</dd>
        </div>
      </>
    )
  }

  return (
    <section id="transferir" className="screen" aria-labelledby="transfer-title">
      <AppHeader current="transfer" onLogout={onLogout} />
      <div className="wrap">
        {pending && (
          <>
            <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="confirm-title">Operação pendente</h1>
            <p className="lead confirm-lead">
              A operação pode ter sido concluída. Repita com a mesma chave para confirmar sem duplicar ou descarte após conferir o extrato.
            </p>

            <div className="confirm-layout">
              <section className="ticket" aria-label="Operação pendente">
                <div className="ticket-top">Resultado desconhecido</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    {pendingSummary(pending)}
                  </dl>
                </div>
              </section>

              <aside className="confirm-side" aria-label="Ações para a operação pendente">
                <div className="callout" role="alert">
                  <p className="section-label">Resultado desconhecido</p>
                  <p>
                    {pendingNotice
                      ? pendingNotice.message
                      : 'A operação pode ter sido concluída. Repetir usa a mesma chave e o mesmo conteúdo, sem duplicar o envio.'}
                  </p>
                  {pendingNotice?.tone === 'rate-limit' && cooldownSeconds > 0 && (
                    <p>Aguarde {cooldownSeconds} segundo(s) antes de repetir.</p>
                  )}
                </div>
                <div className="action-card">
                  <button
                    id="retry-pending"
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void retryPending()}
                    disabled={sending || cooldownSeconds > 0}
                  >
                    {sending ? 'Enviando...' : cooldownSeconds > 0 ? `Aguarde ${cooldownSeconds} s` : 'Repetir envio'}
                  </button>
                  {!discardPrompt && (
                    <button
                      id="ask-discard"
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setDiscardPrompt(true)}
                      disabled={sending}
                    >
                      Descartar operação
                    </button>
                  )}
                  {discardPrompt && (
                    <div className="callout" role="alert">
                      <p className="section-label">Antes de descartar</p>
                      <p>{DISCARD_WARNING}</p>
                      <p><a href="#/statement">Conferir extrato</a></p>
                    </div>
                  )}
                  {discardPrompt && (
                    <>
                      <button
                        id="confirm-discard"
                        type="button"
                        className="btn btn-primary"
                        onClick={confirmDiscard}
                        disabled={sending}
                      >
                        Confirmar descarte
                      </button>
                      <button
                        id="keep-pending"
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setDiscardPrompt(false)}
                        disabled={sending}
                      >
                        Manter operação
                      </button>
                    </>
                  )}
                </div>
              </aside>
            </div>
          </>
        )}

        {!pending && loading && (
          <>
            <h1 id="transfer-title" className="page-title">Transferir</h1>
            <p className="state-note" role="status">Carregando contas...</p>
          </>
        )}

        {!pending && !loading && loadError && (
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

        {!pending && !loading && !loadError && accounts.length === 0 && (
          <>
            <h1 id="transfer-title" className="page-title">Transferir</h1>
            <div className="empty-state" role="status">
              <h2>Nenhuma conta ainda</h2>
              <p>Este cliente não tem contas. Crie a primeira para transferir.</p>
              <a className="btn btn-primary" href="#/accounts">Criar conta</a>
            </div>
          </>
        )}

        {!pending && !loading && !loadError && selectedAccount && step === 'form' && (
          <>
            <div className="page-head">
              <div>
                <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="page-title">Transferir</h1>
                <p className="page-sub">Envie para uma chave fictícia. Você confere os dados antes de confirmar.</p>
              </div>
            </div>

            {blocked && (
              <div className="callout" role="alert">
                <p className="section-label">{cooldownSeconds > 0 ? 'Aguarde para tentar novamente' : 'Conta bloqueada'}</p>
                <p>
                  {cooldownSeconds > 0
                    ? `Limite de requisições excedido. Tente novamente em ${cooldownSeconds} segundo(s).`
                    : 'Não é possível transferir com esta conta. Escolha outra conta ativa, se houver.'}
                </p>
              </div>
            )}

            <div className="panel transfer-form">
              <form className="form-stack" noValidate onSubmit={handleSubmit}>
                {generalError && (
                  <div className="callout" role="alert">
                    <p className="section-label">{errorTitle(generalError)}</p>
                    <p>{generalError.message}</p>
                    {generalError.action === 'statement' && (
                      <p><a href="#/statement">Conferir extrato</a></p>
                    )}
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

        {!pending && !loading && !loadError && selectedAccount && step === 'confirm' && draft && (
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
                    {cooldownSeconds > 0 && (
                      <p>Aguarde {cooldownSeconds} segundo(s) antes de tentar novamente.</p>
                    )}
                  </div>
                )}
                <div className="action-card">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void sendTransfer()}
                    disabled={sending || cooldownSeconds > 0}
                  >
                    {sending ? 'Enviando...' : cooldownSeconds > 0 ? `Aguarde ${cooldownSeconds} s` : 'Confirmar transferência'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={backToForm} disabled={sending}>
                    Voltar e editar
                  </button>
                </div>
              </aside>
            </div>
          </>
        )}

        {!pending && !loading && !loadError && selectedAccount && step === 'receipt' && completed && (
          <>
            <h1 id="transfer-title" ref={titleRef} tabIndex={-1} className="confirm-title">
              {completed.kind === 'transfer' ? 'Transferência concluída' : completed.kind === 'refund' ? 'Devolução concluída' : 'Depósito concluído'}
            </h1>
            <p className="success-note" role="status">
              {completed.kind === 'transfer' ? 'Transferência concluída.' : completed.kind === 'refund' ? 'Devolução concluída.' : 'Depósito de teste concluído.'} O recibo abaixo confirma o envio.
            </p>
            <div className="confirm-layout" style={{ marginTop: '24px' }}>
              <section className="ticket" aria-label="Recibo">
                <div className="ticket-top">Recibo</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    <div className="summary-row">
                      <dt>Tipo</dt>
                      <dd>{kindLabel(completed.kind)}</dd>
                    </div>
                    <div className="summary-row summary-row--value">
                      <dt>Valor</dt>
                      <dd>{formatAmount(completed.receipt.amountCents)}</dd>
                    </div>
                    {completed.kind === 'transfer' && (
                      <>
                        <div className="summary-row">
                          <dt>De</dt>
                          <dd>Conta final {accountFinal(completed.accountId)}</dd>
                        </div>
                        <div className="summary-row">
                          <dt>Para</dt>
                          <dd><span className="key">{completed.typedKey}</span></dd>
                        </div>
                        <div className="summary-row">
                          <dt>Descrição</dt>
                          <dd>{completed.description || 'Sem descrição'}</dd>
                        </div>
                      </>
                    )}
                    {completed.kind === 'refund' && (
                      <div className="summary-row">
                        <dt>Transferência</dt>
                        <dd><span className="key">{completed.accountId}</span></dd>
                      </div>
                    )}
                    {completed.kind === 'test-deposit' && (
                      <div className="summary-row">
                        <dt>Conta</dt>
                        <dd>Conta final {accountFinal(completed.accountId)}</dd>
                      </div>
                    )}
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

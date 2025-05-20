import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react'
import { api, type Account, type StatementItem } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import { accountFinal, accountStatusLabel } from '../lib/accounts.ts'
import { formatStatementDate, statementDescription } from '../lib/statement.ts'
import {
  classifyPaymentError,
  keyForRequest,
  type KeyCycleState,
  type PendingOperation,
  type PendingRefund,
} from '../lib/idempotency.ts'
import {
  buildRefundPayment,
  fetchRefundContext,
  fetchRefundRemaining,
  isRefundAvailabilityError,
  isRefundable,
  refundRemainingAfter,
  validateRefundAmount,
  type RefundContext,
} from '../lib/refund.ts'
import {
  amountInputFromCents,
  clearStoredPending,
  completedFromPending,
  errorTitle,
  executePayment,
  loadInitialPending,
  mappingForUnknown,
  persistPending,
  STORAGE_ERROR_MESSAGE,
  type CompletedPayment,
  type PendingNotice,
} from '../lib/payments.ts'
import type { MappedError } from '../lib/errors.ts'
import { AppHeader } from '../components/AppHeader.tsx'
import { PendingOperation as PendingOperationView } from '../components/PendingOperation.tsx'
import { PaymentReceipt } from '../components/PaymentReceipt.tsx'

interface RefundScreenProps {
  transferId: string
  onLogout: () => void
  onAuthError: (error: MappedError) => void
}

type Step = 'form' | 'confirm' | 'receipt'

interface RefundDraft {
  transferId: string
  amountCents: number
}

const DESTINATION_BLOCKED = 'A operação não pode ser feita com essa conta de destino (o pagador original).'

export function RefundScreen({ transferId, onLogout, onAuthError }: RefundScreenProps) {
  const [accounts, setAccounts] = useState<Account[]>([])
  const [sourceAccountId, setSourceAccountId] = useState('')
  const [item, setItem] = useState<StatementItem | null>(null)
  const [unavailableMessage, setUnavailableMessage] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<MappedError | null>(null)
  const [step, setStep] = useState<Step>('form')
  const [amountInput, setAmountInput] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [generalError, setGeneralError] = useState<MappedError | null>(null)
  const [draft, setDraft] = useState<RefundDraft | null>(null)
  const [keyState, setKeyState] = useState<KeyCycleState | null>(null)
  const [idempotencyKey, setIdempotencyKey] = useState('')
  const [sending, setSending] = useState(false)
  const [completed, setCompleted] = useState<CompletedPayment | null>(null)
  const [pending, setPending] = useState<PendingOperation | null>(() => loadInitialPending())
  const [pendingNotice, setPendingNotice] = useState<PendingNotice | null>(null)
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const [cooldownSeconds, setCooldownSeconds] = useState(0)

  const mounted = useRef(true)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const amountRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    titleRef.current?.focus()
  }, [step, pending, completed])

  useEffect(() => {
    if (!fieldError) return
    amountRef.current?.focus()
  }, [fieldError])

  useEffect(() => {
    if (cooldownSeconds <= 0) return
    const timer = setInterval(() => {
      setCooldownSeconds(previous => (previous > 0 ? previous - 1 : 0))
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownSeconds > 0])

  const fetchContext = useCallback((): Promise<RefundContext> => fetchRefundContext(transferId), [transferId])

  const applyContext = useCallback((context: RefundContext, options?: { fillAmount?: boolean }) => {
    setAccounts(context.accounts)
    setSourceAccountId(context.sourceAccountId)
    setItem(context.item)
    if (context.item && isRefundable(context.item) && context.item.refundableCents !== null) {
      if (options?.fillAmount) setAmountInput(amountInputFromCents(context.item.refundableCents))
      setUnavailableMessage(null)
    } else if (!context.item) {
      setUnavailableMessage('Transferência não encontrada no seu extrato.')
    }
  }, [])

  const loadInitial = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const context = await fetchContext()
      if (!mounted.current) return
      applyContext(context, { fillAmount: true })
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setLoadError(mapped ?? { message: 'Não foi possível carregar a transferência.', action: 'generic' })
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [fetchContext, applyContext, onAuthError])

  useEffect(() => {
    void loadInitial()
  }, [loadInitial])

  const sourceAccount = accounts.find(account => account.id === sourceAccountId) ?? null
  const blocked = sourceAccount?.status === 'BLOCKED' || cooldownSeconds > 0
  const remainingCents = item && isRefundable(item) && item.refundableCents !== null ? item.refundableCents : 0

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending || blocked || !item || !isRefundable(item) || remainingCents <= 0) return
    setGeneralError(null)
    const result = validateRefundAmount(amountInput, remainingCents)
    if (result.error || result.cents <= 0) {
      setFieldError(result.error ?? 'Informe um valor.')
      return
    }
    setFieldError(null)
    const request = buildRefundPayment(transferId, result.cents)
    const cycle = keyForRequest(keyState, request)
    setKeyState(cycle)
    setIdempotencyKey(cycle.idempotencyKey)
    setDraft({ transferId, amountCents: result.cents })
    setStep('confirm')
  }

  function backToForm() {
    if (sending) return
    setStep('form')
    setDraft(null)
    setIdempotencyKey('')
    setGeneralError(null)
  }

  async function refreshContextAfterError(): Promise<RefundContext | null> {
    try {
      const context = await fetchContext()
      if (!mounted.current) return null
      applyContext(context, { fillAmount: false })
      return context
    } catch (err: unknown) {
      if (!mounted.current) return null
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return null
      }
      setGeneralError(mapped ?? { message: 'Não foi possível atualizar a transferência.', action: 'generic' })
      return null
    }
  }

  async function handleAvailabilityError(mapped: MappedError) {
    const context = await refreshContextAfterError()
    if (!context) return
    if (mapped.type === 'urn:dobra:problem:refund-exceeds-remaining' && context.item && isRefundable(context.item)) {
      setStep('form')
      setGeneralError(null)
      setFieldError(mapped.message)
      amountRef.current?.focus()
      return
    }
    if (context.item && isRefundable(context.item)) {
      setStep('form')
      setGeneralError(mapped)
      return
    }
    setStep('form')
    setGeneralError(null)
    setFieldError(null)
    setUnavailableMessage(mapped.message)
  }

  async function handleAccountBlocked() {
    try {
      const result = await api.getAccounts()
      if (!mounted.current) return
      setAccounts(result.items)
      const source = result.items.find(account => account.id === sourceAccountId)
      setStep('form')
      if (source?.status === 'BLOCKED') {
        setGeneralError(null)
        setFieldError(null)
        return
      }
      if (!source) {
        setUnavailableMessage('Conta não disponível.')
        return
      }
      setGeneralError({ message: DESTINATION_BLOCKED, action: 'generic' })
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      if (mapped?.action === 'login') {
        onAuthError(mapped)
        return
      }
      setStep('form')
      setGeneralError(mapped ?? { message: 'Não foi possível recarregar a conta.', action: 'generic' })
    }
  }

  async function handleResourceUnavailable(mapped: MappedError) {
    const context = await refreshContextAfterError()
    if (!context) return
    setStep('form')
    if (!context.item || !isRefundable(context.item)) {
      setGeneralError(null)
      setFieldError(null)
      setUnavailableMessage(mapped.message)
      return
    }
    setGeneralError(mapped)
  }

  async function submitRefund(operation: PendingOperation, fromPending: boolean) {
    if (sending) return
    if (!persistPending(operation)) {
      if (fromPending) setPendingNotice({ tone: 'warning', message: STORAGE_ERROR_MESSAGE })
      else setGeneralError({ message: STORAGE_ERROR_MESSAGE, action: 'generic' })
      return
    }
    setSending(true)
    setGeneralError(null)
    setDiscardPrompt(false)
    if (!fromPending) setPendingNotice(null)
    try {
      const receipt = await executePayment(operation)
      if (!mounted.current) return
      let remainingAfter: number | null = null
      if (operation.kind === 'refund') {
        remainingAfter = await fetchRefundRemaining(operation.transferId)
        if (!mounted.current) return
      }
      clearStoredPending()
      setPending(null)
      setPendingNotice(null)
      setIdempotencyKey('')
      setKeyState(null)
      setFieldError(null)
      setCompleted(completedFromPending(operation, receipt, { remainingAfter }))
      setStep('receipt')
    } catch (err: unknown) {
      if (!mounted.current) return
      const mapped = err as MappedError
      const classification = classifyPaymentError(mapped)

      if (classification === 'keep-pending-login') {
        setPending(operation)
        onAuthError(mapped)
        return
      }

      if (classification === 'retry-same-key') {
        setPending(operation)
        setPendingNotice({ tone: 'unknown', message: mappingForUnknown(mapped) })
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
        setStep('form')
        setGeneralError(mapped)
        void refreshContextAfterError()
        return
      }

      if (mapped?.action === 'login' || mapped?.type === 'urn:dobra:problem:forbidden') {
        onAuthError(mapped)
        return
      }

      if (operation.kind === 'refund' && isRefundAvailabilityError(mapped)) {
        await handleAvailabilityError(mapped)
        return
      }

      if (operation.kind === 'refund' && mapped?.type === 'urn:dobra:problem:account-blocked') {
        await handleAccountBlocked()
        return
      }

      if (
        operation.kind === 'refund'
        && (mapped?.type === 'urn:dobra:problem:account-not-found'
          || mapped?.type === 'urn:dobra:problem:transfer-not-found')
      ) {
        await handleResourceUnavailable(mapped)
        return
      }

      setStep('form')
      setGeneralError(mapped ?? { message: 'Não foi possível devolver.', action: 'generic' })
    } finally {
      if (mounted.current) setSending(false)
    }
  }

  async function sendRefund() {
    if (!draft || sending || !idempotencyKey || cooldownSeconds > 0) return
    const operation: PendingRefund = {
      kind: 'refund',
      transferId: draft.transferId,
      body: { amountCents: draft.amountCents },
      idempotencyKey,
    }
    await submitRefund(operation, false)
  }

  async function retryPending() {
    if (!pending || sending || cooldownSeconds > 0) return
    await submitRefund(pending, true)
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
    setFieldError(null)
    setGeneralError(null)
    setStep('form')
  }

  async function startAnotherRefund() {
    setCompleted(null)
    setDraft(null)
    setIdempotencyKey('')
    setKeyState(null)
    setFieldError(null)
    setGeneralError(null)
    setPendingNotice(null)
    setDiscardPrompt(false)
    setStep('form')
    await loadInitial()
  }

  const remainingAfterCompleted = completed && completed.kind === 'refund' && completed.remainingAfter !== null
    ? completed.remainingAfter
    : 0

  const itemRefundable = item !== null && isRefundable(item) && item.refundableCents !== null
  const showUnavailable = !pending && !loading && !loadError && step === 'form' && accounts.length > 0 && !itemRefundable
  const showBlocked = blocked && cooldownSeconds === 0

  return (
    <section id="devolver" className="screen" aria-labelledby="refund-title">
      <AppHeader current="refund" onLogout={onLogout} />
      <div className="wrap">
        {pending && (
          <PendingOperationView
            titleId="refund-title"
            titleRef={titleRef}
            operation={pending}
            notice={pendingNotice}
            discardPrompt={discardPrompt}
            sending={sending}
            cooldownSeconds={cooldownSeconds}
            onRetry={() => void retryPending()}
            onAskDiscard={() => setDiscardPrompt(true)}
            onConfirmDiscard={confirmDiscard}
            onKeep={() => setDiscardPrompt(false)}
          />
        )}

        {!pending && step !== 'receipt' && loading && (
          <>
            <h1 id="refund-title" className="page-title">Devolver</h1>
            <p className="state-note" role="status">Carregando transferência...</p>
          </>
        )}

        {!pending && step !== 'receipt' && !loading && loadError && (
          <>
            <h1 id="refund-title" className="page-title">Devolver</h1>
            <div className="callout" role="alert">
              <p className="section-label">{errorTitle(loadError)}</p>
              <p>{loadError.message}</p>
              <button type="button" className="btn btn-secondary state-action" onClick={() => void loadInitial()}>
                Tentar novamente
              </button>
            </div>
          </>
        )}

        {!pending && step !== 'receipt' && !loading && !loadError && accounts.length === 0 && (
          <>
            <h1 id="refund-title" className="page-title">Devolver</h1>
            <div className="empty-state" role="status">
              <h2>Nenhuma conta ainda</h2>
              <p>Este cliente não tem contas. Crie a primeira para receber e devolver transferências.</p>
              <a className="btn btn-primary" href="#/accounts">Criar conta</a>
            </div>
          </>
        )}

        {!pending && showUnavailable && (
          <>
            <h1 id="refund-title" className="page-title">Devolver</h1>
            <div className="empty-state" role="status">
              <h2>Devolução indisponível</h2>
              <p>{unavailableMessage ?? 'Esta transferência não tem valor disponível para devolução.'}</p>
              <a className="btn btn-secondary" href="#/statement">Ver extrato</a>
            </div>
          </>
        )}

        {!pending && !loading && !loadError && itemRefundable && item && step === 'form' && (
          <>
            <div className="page-head">
              <div>
                <h1 id="refund-title" ref={titleRef} tabIndex={-1} className="page-title">Devolver</h1>
                <p className="page-sub">Devolva parte ou o total de uma transferência recebida. Você confere o valor antes de confirmar.</p>
              </div>
            </div>

            {showBlocked && (
              <div className="callout" role="alert">
                <p className="section-label">Conta bloqueada</p>
                <p>Não é possível devolver com esta conta. Escolha outra transferência recebida em uma conta ativa, se houver.</p>
              </div>
            )}

            <div className="confirm-layout">
              <section className="ticket" aria-label="Transferência recebida">
                <div className="ticket-top">Transferência recebida</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    <div className="summary-row">
                      <dt>Conta</dt>
                      <dd>Conta final {accountFinal(sourceAccountId)} · {accountStatusLabel(sourceAccount?.status ?? 'ACTIVE')}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Valor recebido</dt>
                      <dd>{formatAmount(item.amountCents)}</dd>
                    </div>
                    <div className="summary-row summary-row--value">
                      <dt>Restante devolvível</dt>
                      <dd>{formatAmount(remainingCents)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Descrição</dt>
                      <dd>{statementDescription(item)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Data</dt>
                      <dd>{formatStatementDate(item.createdAt)} (America/Sao_Paulo)</dd>
                    </div>
                  </dl>
                </div>
              </section>

              <div className="panel">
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
                  {cooldownSeconds > 0 && (
                    <div className="callout" role="alert">
                      <p className="section-label">Aguarde para tentar novamente</p>
                      <p>Limite de requisições excedido. Tente novamente em {cooldownSeconds} segundo(s).</p>
                    </div>
                  )}
                  <div className="field">
                    <label htmlFor="refund-amount">Valor da devolução (R$)</label>
                    <input
                      ref={amountRef}
                      id="refund-amount"
                      name="amount"
                      type="text"
                      inputMode="decimal"
                      value={amountInput}
                      onChange={(event) => {
                        setAmountInput(event.target.value)
                        if (fieldError) setFieldError(null)
                        if (generalError) setGeneralError(null)
                      }}
                      autoComplete="off"
                      placeholder="0,00"
                      disabled={blocked || sending}
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={`refund-amount-hint${fieldError ? ' refund-amount-error' : ''}`}
                    />
                    <p id="refund-amount-hint" className="field-hint">
                      Restante devolvível: <strong>{formatAmount(remainingCents)}</strong>. Você pode devolver parte ou o total.
                    </p>
                    {fieldError && (
                      <p id="refund-amount-error" className="field-error" role="alert">{fieldError}</p>
                    )}
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={blocked || sending}>
                    Continuar
                  </button>
                  <a className="text-link" href="#/statement">Voltar ao extrato</a>
                </form>
              </div>
            </div>
          </>
        )}

        {!pending && !loading && !loadError && itemRefundable && item && step === 'confirm' && draft && (
          <>
            <button type="button" className="text-link back-link" onClick={backToForm} disabled={sending}>
              ← Voltar e editar
            </button>
            <h1 id="refund-title" ref={titleRef} tabIndex={-1} className="confirm-title">Confirmar devolução</h1>
            <p className="lead confirm-lead">
              Confira os dados antes de enviar. A devolução sai da sua conta e vai para o pagador original.
            </p>

            <div className="confirm-layout">
              <section className="ticket" aria-label="Resumo da devolução">
                <div className="ticket-top">Resumo da devolução</div>
                <div className="ticket-body">
                  <dl className="summary-list">
                    <div className="summary-row">
                      <dt>Tipo</dt>
                      <dd>Devolução</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Conta</dt>
                      <dd>Conta final {accountFinal(sourceAccountId)}</dd>
                    </div>
                    <div className="summary-row summary-row--value">
                      <dt>Valor</dt>
                      <dd>{formatAmount(draft.amountCents)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Restante antes</dt>
                      <dd>{formatAmount(remainingCents)}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Restante depois</dt>
                      <dd>{formatAmount(refundRemainingAfter(remainingCents, draft.amountCents))}</dd>
                    </div>
                    <div className="summary-row">
                      <dt>Transferência</dt>
                      <dd><span className="key">{draft.transferId}</span></dd>
                    </div>
                  </dl>
                </div>
              </section>

              <aside className="confirm-side" aria-label="Confirmação">
                <div className="callout">
                  <p className="section-label">Antes de enviar</p>
                  <p>O valor será debitado da sua conta e creditado no pagador original. Confira o restante devolvível.</p>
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
                {cooldownSeconds > 0 && !generalError && (
                  <div className="callout" role="alert">
                    <p className="section-label">Aguarde para tentar novamente</p>
                    <p>Limite de requisições excedido. Tente novamente em {cooldownSeconds} segundo(s).</p>
                  </div>
                )}
                <div className="action-card">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void sendRefund()}
                    disabled={sending || cooldownSeconds > 0}
                  >
                    {sending ? 'Enviando...' : cooldownSeconds > 0 ? `Aguarde ${cooldownSeconds} s` : 'Confirmar devolução'}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={backToForm} disabled={sending}>
                    Voltar e editar
                  </button>
                </div>
              </aside>
            </div>
          </>
        )}

        {!pending && step === 'receipt' && completed && (
          <PaymentReceipt
            titleId="refund-title"
            titleRef={titleRef}
            completed={completed}
            actions={completed.kind === 'refund' && remainingAfterCompleted > 0
              ? [
                  { label: 'Devolver o restante', onClick: () => void startAnotherRefund(), variant: 'primary' },
                  { label: 'Ver extrato', href: '#/statement', variant: 'secondary' },
                  { label: 'Voltar ao início', href: '#/home', variant: 'secondary' },
                ]
              : [
                  { label: 'Ver extrato', href: '#/statement', variant: 'primary' },
                  { label: 'Voltar ao início', href: '#/home', variant: 'secondary' },
                ]}
          />
        )}
      </div>
    </section>
  )
}

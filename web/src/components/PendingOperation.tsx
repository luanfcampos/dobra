import type { RefObject } from 'react'
import { accountFinal } from '../lib/accounts.ts'
import { formatAmount } from '../lib/money.ts'
import type { PendingOperation as PendingOperationData } from '../lib/idempotency.ts'
import { DISCARD_WARNING, type PendingNotice } from '../lib/payments.ts'

interface PendingOperationProps {
  titleId: string
  titleRef: RefObject<HTMLHeadingElement | null>
  operation: PendingOperationData
  notice: PendingNotice | null
  discardPrompt: boolean
  sending: boolean
  cooldownSeconds: number
  onRetry: () => void
  onAskDiscard: () => void
  onConfirmDiscard: () => void
  onKeep: () => void
}

function pendingSummary(operation: PendingOperationData) {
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

export function PendingOperation({
  titleId,
  titleRef,
  operation,
  notice,
  discardPrompt,
  sending,
  cooldownSeconds,
  onRetry,
  onAskDiscard,
  onConfirmDiscard,
  onKeep,
}: PendingOperationProps) {
  return (
    <>
      <h1 id={titleId} ref={titleRef} tabIndex={-1} className="confirm-title">Operação pendente</h1>
      <p className="lead confirm-lead">
        A operação pode ter sido concluída. Repita com a mesma chave para confirmar sem duplicar ou descarte após conferir o extrato.
      </p>

      <div className="confirm-layout">
        <section className="ticket" aria-label="Operação pendente">
          <div className="ticket-top">Resultado desconhecido</div>
          <div className="ticket-body">
            <dl className="summary-list">
              {pendingSummary(operation)}
            </dl>
          </div>
        </section>

        <aside className="confirm-side" aria-label="Ações para a operação pendente">
          <div className="callout" role="alert">
            <p className="section-label">Resultado desconhecido</p>
            <p>
              {notice
                ? notice.message
                : 'A operação pode ter sido concluída. Repetir usa a mesma chave e o mesmo conteúdo, sem duplicar o envio.'}
            </p>
            {notice?.tone === 'rate-limit' && cooldownSeconds > 0 && (
              <p>Aguarde {cooldownSeconds} segundo(s) antes de repetir.</p>
            )}
          </div>
          <div className="action-card">
            <button
              id="retry-pending"
              type="button"
              className="btn btn-primary"
              onClick={onRetry}
              disabled={sending || cooldownSeconds > 0}
            >
              {sending ? 'Enviando...' : cooldownSeconds > 0 ? `Aguarde ${cooldownSeconds} s` : 'Repetir envio'}
            </button>
            {!discardPrompt && (
              <button
                id="ask-discard"
                type="button"
                className="btn btn-secondary"
                onClick={onAskDiscard}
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
                  onClick={onConfirmDiscard}
                  disabled={sending}
                >
                  Confirmar descarte
                </button>
                <button
                  id="keep-pending"
                  type="button"
                  className="btn btn-secondary"
                  onClick={onKeep}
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
  )
}

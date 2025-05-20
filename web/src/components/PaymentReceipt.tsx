import type { RefObject } from 'react'
import { accountFinal } from '../lib/accounts.ts'
import { formatAmount } from '../lib/money.ts'
import { formatStatementDate } from '../lib/statement.ts'
import {
  kindLabel,
  paymentSuccessNote,
  paymentTitle,
  type CompletedPayment,
} from '../lib/payments.ts'

export interface ReceiptAction {
  label: string
  href?: string
  onClick?: () => void
  variant: 'primary' | 'secondary'
}

interface PaymentReceiptProps {
  titleId: string
  titleRef: RefObject<HTMLHeadingElement | null>
  completed: CompletedPayment
  actions: ReceiptAction[]
}

export function PaymentReceipt({ titleId, titleRef, completed, actions }: PaymentReceiptProps) {
  return (
    <>
      <h1 id={titleId} ref={titleRef} tabIndex={-1} className="confirm-title">
        {paymentTitle(completed.kind)}
      </h1>
      <p className="success-note" role="status">
        {paymentSuccessNote(completed.kind)} O recibo abaixo confirma o envio.
      </p>
      <div className="confirm-layout receipt-layout">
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
                  {completed.accountId && (
                    <div className="summary-row">
                      <dt>De</dt>
                      <dd>Conta final {accountFinal(completed.accountId)}</dd>
                    </div>
                  )}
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
              {completed.kind === 'refund' && completed.transferId && (
                <div className="summary-row">
                  <dt>Transferência</dt>
                  <dd><span className="key">{completed.transferId}</span></dd>
                </div>
              )}
              {completed.kind === 'refund' && completed.remainingAfter !== null && (
                <div className="summary-row">
                  <dt>Restante devolvível</dt>
                  <dd>{formatAmount(completed.remainingAfter)}</dd>
                </div>
              )}
              {completed.kind === 'test-deposit' && completed.accountId && (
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
            {actions.map(action => action.href ? (
              <a
                key={`${action.href}-${action.label}`}
                className={`btn btn-${action.variant}`}
                href={action.href}
              >
                {action.label}
              </a>
            ) : (
              <button
                key={`button-${action.label}`}
                type="button"
                className={`btn btn-${action.variant}`}
                onClick={action.onClick}
              >
                {action.label}
              </button>
            ))}
          </div>
        </aside>
      </div>
    </>
  )
}

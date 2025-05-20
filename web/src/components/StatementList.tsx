import type { StatementItem } from '../lib/api.ts'
import { formatAmount } from '../lib/money.ts'
import {
  formatStatementDate,
  statementDescription,
  statementDirectionLabel,
  statementSignedAmount,
  statementTypeLabel,
} from '../lib/statement.ts'
import { canOfferRefund } from '../lib/refund.ts'
import { routeToHash } from '../lib/routes.ts'

interface StatementListProps {
  items: StatementItem[]
  label: string
}

export function StatementList({ items, label }: StatementListProps) {
  return (
    <ul className="statement-list" aria-label={label}>
      {items.map(item => {
        const incoming = item.direction === 'C'
        const tone = incoming ? 'in' : 'out'
        return (
          <li key={item.id} className="entry">
            <span className={`entry-sign entry-sign--${tone}`} aria-hidden="true">
              {incoming ? '+' : '-'}
            </span>
            <div className="entry-main">
              <p className={`entry-type entry-type--${tone}`}>
                {statementDirectionLabel(item.direction)} · {statementTypeLabel(item.type)}
              </p>
              <p className="entry-desc">{statementDescription(item)}</p>
              <p className="entry-date">
                <time dateTime={item.createdAt}>{formatStatementDate(item.createdAt)}</time>
              </p>
            </div>
            <div className="entry-values">
              <p className={`entry-amount entry-amount--${tone}`}>{statementSignedAmount(item)}</p>
              <p className="entry-after">Saldo após: {formatAmount(item.balanceAfterCents)}</p>
              {canOfferRefund(item) && item.transferId && (
                <a
                  className="text-link entry-refund"
                  href={routeToHash('refund', item.transferId)}
                  aria-label={`Devolver ${formatAmount(item.refundableCents ?? 0)} de ${statementDescription(item)}`}
                >
                  Devolver
                </a>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

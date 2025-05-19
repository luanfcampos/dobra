import type { MovementType, StatementItem } from './api.ts'
import { formatAmountSigned } from './money.ts'

const dateFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

export function formatStatementDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map(part => [part.type, part.value]))
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}`
}

export function statementTypeLabel(type: MovementType): string {
  if (type === 'DEPOSIT') return 'Depósito'
  if (type === 'TRANSFER') return 'Transferência'
  return 'Devolução'
}

export function statementDirectionLabel(direction: 'C' | 'D'): 'Entrada' | 'Saída' {
  return direction === 'C' ? 'Entrada' : 'Saída'
}

export function statementSignedAmount(item: Pick<StatementItem, 'direction' | 'amountCents'>): string {
  return formatAmountSigned(item.direction === 'C' ? item.amountCents : -item.amountCents)
}

export function statementDescription(item: Pick<StatementItem, 'description'>): string {
  const text = item.description?.trim()
  return text ? item.description ?? '' : 'Sem descrição'
}

export function mergeStatementItems(existing: StatementItem[], incoming: StatementItem[]): StatementItem[] {
  const seen = new Set(existing.map(item => item.id))
  const merged = [...existing]
  for (const item of incoming) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    merged.push(item)
  }
  return merged
}

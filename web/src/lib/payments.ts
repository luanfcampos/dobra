import type { MappedError } from './errors.ts'
import { api } from './api.ts'
import { getClientId } from './auth.ts'
import {
  discardPending,
  getSessionStorage,
  readPending,
  savePending,
  type PendingOperation,
} from './idempotency.ts'

export interface PaymentReceipt {
  id: string
  type: string
  amountCents: number
  createdAt: string
}

export interface CompletedPayment {
  receipt: PaymentReceipt
  kind: PendingOperation['kind']
  accountId?: string
  transferId?: string
  typedKey?: string
  description?: string
  remainingAfter: number | null
}

export interface PendingNotice {
  tone: 'unknown' | 'rate-limit' | 'warning'
  message: string
}

export const DISCARD_WARNING = 'Antes de descartar, confira o extrato. Um novo envio pode duplicar o pagamento.'
export const STORAGE_ERROR_MESSAGE = 'Não foi possível guardar a operação pendente neste navegador. Verifique se o armazenamento da sessão está disponível e tente novamente.'

export function errorTitle(error: MappedError): string {
  return error.action === 'retry' && /conex/i.test(error.message) ? 'Sem conexão' : 'Erro'
}

export function amountInputFromCents(cents: number): string {
  const reais = Math.floor(cents / 100)
  const centavos = cents % 100
  return `${reais},${centavos.toString().padStart(2, '0')}`
}

export function kindLabel(kind: PendingOperation['kind']): string {
  if (kind === 'transfer') return 'Transferência'
  if (kind === 'refund') return 'Devolução'
  return 'Depósito de teste'
}

export function paymentTitle(kind: PendingOperation['kind']): string {
  if (kind === 'transfer') return 'Transferência concluída'
  if (kind === 'refund') return 'Devolução concluída'
  return 'Depósito concluído'
}

export function paymentSuccessNote(kind: PendingOperation['kind']): string {
  if (kind === 'transfer') return 'Transferência concluída.'
  if (kind === 'refund') return 'Devolução concluída.'
  return 'Depósito de teste concluído.'
}

export function executePayment(pending: PendingOperation): Promise<PaymentReceipt> {
  if (pending.kind === 'transfer') return api.transfer(pending.idempotencyKey, pending.body)
  if (pending.kind === 'refund') return api.refund(pending.idempotencyKey, pending.transferId, pending.body.amountCents)
  return api.testDeposit(pending.idempotencyKey, pending.body)
}

export function mappingForUnknown(error: MappedError | null | undefined): string {
  if (error?.kind === 'timeout') return 'Tempo esgotado. A operação pode ter sido concluída.'
  if (error?.kind === 'network') return 'Sem conexão. A operação pode ter sido concluída.'
  const message = error?.message ?? 'Não foi possível confirmar o resultado.'
  return `${message} A operação pode ter sido concluída.`
}

export function completedFromPending(
  pending: PendingOperation,
  receipt: PaymentReceipt,
  options: { typedKey?: string; remainingAfter?: number | null } = {},
): CompletedPayment {
  if (pending.kind === 'transfer') {
    return {
      receipt,
      kind: 'transfer',
      accountId: pending.body.fromAccountId,
      typedKey: options.typedKey ?? pending.body.toKey,
      description: pending.body.description ?? '',
      remainingAfter: null,
    }
  }
  if (pending.kind === 'refund') {
    return {
      receipt,
      kind: 'refund',
      transferId: pending.transferId,
      remainingAfter: options.remainingAfter ?? null,
    }
  }
  return {
    receipt,
    kind: 'test-deposit',
    accountId: pending.body.accountId,
    remainingAfter: null,
  }
}

export function loadInitialPending(): PendingOperation | null {
  const clientId = getClientId()
  const storage = getSessionStorage()
  if (!clientId || !storage) return null
  return readPending(storage, clientId)
}

export function persistPending(operation: PendingOperation): boolean {
  const clientId = getClientId()
  const storage = getSessionStorage()
  if (!clientId || !storage) return false
  return savePending(storage, clientId, operation)
}

export function clearStoredPending(): void {
  const clientId = getClientId()
  const storage = getSessionStorage()
  if (!clientId || !storage) return
  discardPending(storage, clientId)
}

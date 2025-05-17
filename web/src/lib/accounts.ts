import type { AccountStatus } from './api.ts'

export function accountStatusLabel(status: AccountStatus): string {
  return status === 'ACTIVE' ? 'Ativa' : 'Bloqueada'
}

export function accountFinal(id: string): string {
  return id.slice(-4)
}

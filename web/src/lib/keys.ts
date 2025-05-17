import type { KeyType } from './api.ts'

export const EMAIL_KEY_ERROR = 'Informe um e-mail válido terminado em @example.invalid.'
export const PHONE_KEY_ERROR = 'Informe um telefone no formato +000 seguido de 10 dígitos.'

export type KeyValidation =
  | { ok: true; normalized: string }
  | { ok: false; message: string }

const EMAIL_PATTERN = /^(?!\.)(?!.*\.\.)([A-Z0-9_'+\-.]*)[A-Z0-9_+-]@([A-Z0-9][A-Z0-9-]*\.)+[A-Z]{2,}$/i
const PHONE_PATTERN = /^\+000(?:[ ()-]*\d){10}[ ()-]*$/
const SANDBOX_DOMAIN = '@example.invalid'

export function validateEmailKey(raw: string): KeyValidation {
  const normalized = raw.trim().toLowerCase()
  if (
    normalized.length === 0 ||
    normalized.length > 77 ||
    !normalized.endsWith(SANDBOX_DOMAIN) ||
    !EMAIL_PATTERN.test(normalized)
  ) {
    return { ok: false, message: EMAIL_KEY_ERROR }
  }
  return { ok: true, normalized }
}

export function validatePhoneKey(raw: string): KeyValidation {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > 32 || !PHONE_PATTERN.test(trimmed)) {
    return { ok: false, message: PHONE_KEY_ERROR }
  }
  return { ok: true, normalized: trimmed.replace(/[ ()-]/g, '') }
}

export function keyTypeLabel(type: KeyType): string {
  if (type === 'EMAIL') return 'E-mail'
  if (type === 'PHONE') return 'Telefone'
  return 'Aleatória'
}

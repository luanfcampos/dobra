import type { MappedError } from './errors.ts'
import { validateEmailKey, validatePhoneKey } from './keys.ts'

const RANDOM_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const INVALID_KEY_MESSAGE = 'Informe uma chave válida: e-mail terminado em @example.invalid, telefone +000 com 10 dígitos ou chave aleatória.'
const DESCRIPTION_ERROR = 'A descrição pode ter no máximo 140 caracteres.'

export type TransferKeyValidation =
  | { ok: true; normalized: string }
  | { ok: false; message: string }

export function validateTransferKey(raw: string): TransferKeyValidation {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: false, message: 'Informe a chave de destino.' }
  if (trimmed.includes('@')) {
    const result = validateEmailKey(trimmed)
    return result.ok ? result : { ok: false, message: result.message }
  }
  if (trimmed.startsWith('+')) {
    const result = validatePhoneKey(trimmed)
    return result.ok ? result : { ok: false, message: result.message }
  }
  if (RANDOM_KEY.test(trimmed)) return { ok: true, normalized: trimmed.toLowerCase() }
  return { ok: false, message: INVALID_KEY_MESSAGE }
}

export function sanitizeDescription(raw: string): string {
  return raw.replace(/\u0000/g, '')
}

export function prepareDescription(raw: string): { value: string; error?: string } {
  const value = sanitizeDescription(raw).trim()
  if (value.length > 140) return { value, error: DESCRIPTION_ERROR }
  return { value }
}

export interface TransferPayload {
  fromAccountId: string
  toKey: string
  amountCents: number
  description?: string
}

export function buildTransferPayload(
  fromAccountId: string,
  normalizedKey: string,
  amountCents: number,
  rawDescription: string,
): TransferPayload {
  const { value } = prepareDescription(rawDescription)
  const payload: TransferPayload = { fromAccountId, toKey: normalizedKey, amountCents }
  if (value) payload.description = value
  return payload
}

export function transferErrorField(error: MappedError | null): 'key' | 'amount' | null {
  if (!error?.type) return null
  if (error.type === 'urn:dobra:problem:insufficient-funds' || error.type === 'urn:dobra:problem:daily-limit-exceeded') {
    return 'amount'
  }
  if (error.type === 'urn:dobra:problem:key-not-found' || error.type === 'urn:dobra:problem:same-account') {
    return 'key'
  }
  return null
}

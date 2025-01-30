import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export function generateSecret(id: string, key: Buffer) {
  const secret = 'whsec_' + randomBytes(32).toString('base64')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(id))
  const encrypted = Buffer.concat([nonce, cipher.update(secret), cipher.final(), cipher.getAuthTag()])
  return { secret, encrypted }
}

export function decryptSecret(id: string, key: Buffer, encrypted: Buffer) {
  const cipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
  cipher.setAAD(Buffer.from(id))
  cipher.setAuthTag(encrypted.subarray(-16))
  return Buffer.concat([cipher.update(encrypted.subarray(12, -16)), cipher.final()]).toString()
}

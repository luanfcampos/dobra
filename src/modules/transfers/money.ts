import { Problem } from '../../errors.ts'

// JSON.parse rounds IEEE-754 numbers. Inspect the original token before trusting
// its numeric value, including decimal and exponent representations.
export function validateMoneyTokens(body: string) {
  JSON.parse(body, (key: string, value: unknown, context?: { source?: string }) => {
    if (key !== 'amountCents' || typeof value !== 'number') return value
    const parts = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(context?.source ?? '')
    if (!parts || !Number.isSafeInteger(value)) {
      throw new Problem(400, 'invalid-input', 'Valor monetário inválido.')
    }
    const fraction = parts[2] ?? ''
    const digits = (parts[1]! + fraction).replace(/0+$/, '')
    const scale = fraction.length - Number(parts[3] ?? 0)
    const trailingZeros = parts[1]!.length + fraction.length - digits.length
    if (digits && scale > trailingZeros) {
      throw new Problem(400, 'invalid-input', 'Valor monetário fracionário.')
    }
    return value
  })
}

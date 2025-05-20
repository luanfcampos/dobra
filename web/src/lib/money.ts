export function parseAmount(input: string): { cents: number; error?: string } {
  const trimmed = input.trim()
  if (!/^\d+(?:[,.]\d{1,2})?$/.test(trimmed)) {
    return { cents: 0, error: 'Valor inválido. Use apenas números com até duas casas decimais.' }
  }
  const [reaisPart = '0', centavosPart = ''] = trimmed.split(/[,.]/)
  const cents = BigInt(reaisPart) * 100n + BigInt(centavosPart.padEnd(2, '0') || '0')
  if (cents <= 0n) {
    return { cents: 0, error: 'O valor deve ser maior que zero.' }
  }
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { cents: 0, error: 'Valor fora do intervalo permitido.' }
  }
  return { cents: Number(cents) }
}

export function formatAmount(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const reais = Math.floor(abs / 100)
  const centavos = abs % 100
  return `${sign}R$ ${reais.toLocaleString('pt-BR')},${centavos.toString().padStart(2, '0')}`
}

export function formatAmountSigned(cents: number): string {
  if (cents === 0) return formatAmount(0)
  const sign = cents > 0 ? '+' : '-'
  return `${sign} ${formatAmount(Math.abs(cents))}`
}
export function parseAmount(input: string): { cents: number; error?: string } {
  const trimmed = input.trim().replace(',', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
    return { cents: 0, error: 'Valor inválido. Use apenas números com até duas casas decimais.' }
  }
  const parts = trimmed.split('.')
  const reaisPart = parts[0] ?? '0'
  const reais = parseInt(reaisPart, 10)
  const centavosPart = parts[1] ?? ''
  const centavos = centavosPart ? parseInt(centavosPart.padEnd(2, '0').slice(0, 2), 10) : 0
  const cents = reais * 100 + centavos
  if (cents <= 0) {
    return { cents: 0, error: 'O valor deve ser maior que zero.' }
  }
  if (cents > Number.MAX_SAFE_INTEGER) {
    return { cents: 0, error: 'Valor fora do intervalo permitido.' }
  }
  return { cents }
}

export function formatAmount(cents: number): string {
  const sign = cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const reais = Math.floor(abs / 100)
  const centavos = abs % 100
  return `${sign}R$ ${reais.toLocaleString('pt-BR')},${centavos.toString().padStart(2, '0')}`
}

export function formatAmountSigned(cents: number): string {
  const sign = cents > 0 ? '+' : cents < 0 ? '-' : ''
  const abs = Math.abs(cents)
  const reais = Math.floor(abs / 100)
  const centavos = abs % 100
  return `${sign} R$ ${reais.toLocaleString('pt-BR')},${centavos.toString().padStart(2, '0')}`
}
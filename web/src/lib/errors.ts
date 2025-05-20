export interface Problem {
  type: string
  title: string
  status: number
  detail: string
  instance: string
}

export interface MappedError {
  message: string
  action: 'field' | 'retry' | 'login' | 'statement' | 'generic'
  retryAfter?: number
  type?: string
  kind?: 'network' | 'timeout' | 'non-json'
}

const MESSAGES: Record<string, string> = {
  'urn:dobra:problem:insufficient-funds': 'Saldo insuficiente.',
  'urn:dobra:problem:daily-limit-exceeded': 'Limite diário excedido.',
  'urn:dobra:problem:key-not-found': 'Chave não encontrada.',
  'urn:dobra:problem:same-account': 'Não é possível transferir para a própria conta.',
  'urn:dobra:problem:account-blocked': 'Conta bloqueada.',
  'urn:dobra:problem:invalid-input': 'Entrada inválida.',
  'urn:dobra:problem:http-400': 'Entrada inválida.',
  'urn:dobra:problem:account-not-found': 'Conta não disponível.',
  'urn:dobra:problem:transfer-not-found': 'Transferência não disponível.',
  'urn:dobra:problem:refund-expired': 'Prazo para devolução expirado.',
  'urn:dobra:problem:already-refunded': 'Transferência já devolvida.',
  'urn:dobra:problem:refund-exceeds-remaining': 'Valor excede o restante devolvível.',
  'urn:dobra:problem:not-refundable': 'Esta operação não pode ser devolvida.',
  'urn:dobra:problem:key-already-registered': 'Chave já cadastrada.',
  'urn:dobra:problem:operation-busy': 'Operação em andamento. Tente novamente.',
  'urn:dobra:problem:internal-error': 'Erro interno.',
  'urn:dobra:problem:idempotency-key-reused': 'Chave de idempotência reutilizada. Verifique o extrato.',
  'urn:dobra:problem:unauthorized': 'Sessão expirada. Entre novamente.',
  'urn:dobra:problem:forbidden': 'Escopo insuficiente.',
}

const FIELD_ERRORS = new Set([
  'urn:dobra:problem:insufficient-funds',
  'urn:dobra:problem:daily-limit-exceeded',
  'urn:dobra:problem:key-not-found',
  'urn:dobra:problem:same-account',
  'urn:dobra:problem:invalid-input',
  'urn:dobra:problem:http-400',
  'urn:dobra:problem:key-already-registered',
  'urn:dobra:problem:refund-exceeds-remaining',
  'urn:dobra:problem:not-refundable',
])

const RETRY_ERRORS = new Set([
  'urn:dobra:problem:operation-busy',
  'urn:dobra:problem:internal-error',
])

const LOGIN_ERRORS = new Set([
  'urn:dobra:problem:unauthorized',
  'urn:dobra:problem:forbidden',
])

const STATEMENT_ERRORS = new Set([
  'urn:dobra:problem:idempotency-key-reused',
])

export function mapProblem(problem: Problem | null, options?: { retryAfter?: number; isNonJson?: boolean; isNetworkError?: boolean; isTimeout?: boolean; status?: number }): MappedError {
  if (options?.isNetworkError) {
    return { message: 'Sem conexão.', action: 'retry', kind: 'network' }
  }

  if (options?.isTimeout) {
    return { message: 'Tempo esgotado. A operação pode ter sido concluída.', action: 'retry', kind: 'timeout' }
  }

  if (options?.isNonJson) {
    const status = options.status ?? 500
    return { message: `Erro inesperado (${status})`, action: 'generic', kind: 'non-json' }
  }

  if (!problem) {
    return { message: 'Erro inesperado.', action: 'generic' }
  }

  const type = problem.type
  const message = MESSAGES[type] ?? (problem.status ? `Erro inesperado (${problem.status}).` : 'Erro inesperado.')

  let action: MappedError['action'] = 'generic'
  if (FIELD_ERRORS.has(type)) action = 'field'
  else if (RETRY_ERRORS.has(type)) action = 'retry'
  else if (LOGIN_ERRORS.has(type)) action = 'login'
  else if (STATEMENT_ERRORS.has(type)) action = 'statement'

  if (type === 'urn:dobra:problem:http-429' || problem.status === 429) {
    const retryAfter = options?.retryAfter ?? Math.ceil((problem.status === 429 ? 60 : 0))
    return {
      message: retryAfter > 0
        ? `Limite de requisições excedido. Tente novamente em ${retryAfter} segundo(s).`
        : 'Limite de requisições excedido.',
      action: 'retry',
      retryAfter,
      type,
    }
  }

  return { message, action, type }
}
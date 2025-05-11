# Dobra

**A Dobra é uma simulação educacional, sem vínculo com o Pix oficial ou com o Banco Central. Não movimenta dinheiro real.**

API REST de pagamentos fictícios que demonstra como movimentar valores entre contas com consistência contábil, segurança, concorrência e recuperação de falhas.

## Funcionalidades

- Autenticação com JWT e autorização por escopos.
- Criação de contas e cadastro de chaves fictícias.
- Depósitos, transferências e devoluções idempotentes.
- Extrato paginado por cursor e limite diário de transferências.
- Ledger de partidas dobradas e reconciliação de saldos.
- Publicação de eventos com transactional outbox.
- Webhooks assinados, retentativas e fila de falhas.
- Documentação interativa com Swagger UI.

## Tecnologias

| Área | Tecnologias |
| --- | --- |
| Runtime e linguagem | Node.js, TypeScript, pnpm |
| API | Fastify, Zod, OpenAPI |
| Persistência | PostgreSQL, Kysely, node-pg-migrate |
| Mensageria | RabbitMQ |
| Segurança | JOSE, Standard Webhooks |
| Observabilidade | Pino, OpenTelemetry |
| Testes | node:test, Testcontainers, fast-check, k6 |
| Infraestrutura | Docker, Docker Compose, GitHub Actions |

## Arquitetura

A aplicação é um monólito modular. A API, o relay do outbox e o consumidor de webhooks compartilham o PostgreSQL, enquanto o RabbitMQ transporta as notificações.

```mermaid
flowchart LR
    C[Cliente] --> A[API Fastify]
    A --> P[(PostgreSQL)]
    P --> R[Relay outbox]
    R --> Q[RabbitMQ]
    Q --> W[Consumidor]
    W --> H[Receptor HTTPS]
    W --> P
    R --> D[Fila de falhas]
```

## Execução local

Pré-requisitos:

- Node.js 22.24.0
- Docker Engine e Docker Compose v2
- OpenSSL

Na raiz do projeto, execute:

```sh
./scripts/up.sh
```

O comando gera credenciais locais, inicializa os serviços e aplica as migrações automaticamente.

- [Swagger UI](http://127.0.0.1:3000/docs)
- [OpenAPI](http://127.0.0.1:3000/docs/json)
- [Healthcheck](http://127.0.0.1:3000/health)
- [Prontidão dos serviços](http://127.0.0.1:3000/ready)
O healthcheck verifica o banco. A prontidão verifica também a disponibilidade do relay e do consumidor.

Para encerrar os serviços preservando os volumes:

```sh
docker compose down
```

## Demonstração

Crie um cliente fictício com credenciais geradas localmente:

```sh
docker compose run --rm --no-deps migrate \
  node --experimental-strip-types scripts/create-client.ts \
  Demo accounts:read accounts:write transfers:read transfers:write webhooks:write
```

Crie outro cliente com o escopo `admin` para os depósitos de teste. Guarde as credenciais de ambos em local privado.

No Swagger UI, siga este fluxo:

1. Autentique os clientes em `POST /v1/auth/token` e use **Authorize** para selecionar o token.
2. Crie duas contas e cadastre uma chave `RANDOM` na conta de destino.
3. Use o cliente administrativo para depositar centavos fictícios na conta de origem.
4. Realize uma transferência com o token do titular da conta pagadora.
5. Consulte o saldo, o recibo e o extrato.
6. Use o token do recebedor para solicitar uma devolução parcial ou integral.

Exemplo de transferência, substituindo o identificador e a chave pelos dados fictícios criados:

```json
{
  "fromAccountId": "698ec0aa-bee2-4a12-a566-1b840b03d0e2",
  "toKey": "ana@example.invalid",
  "amountCents": 2590,
  "description": "Almoço"
}
```

Depósitos, transferências e devoluções exigem o cabeçalho `Idempotency-Key`. Repetir o mesmo pedido com a mesma chave recupera o recibo durante o período de retenção de sete dias.

## Endpoints

| Método | Rota | Descrição |
| --- | --- | --- |
| POST | `/v1/auth/token` | Emitir token |
| POST | `/v1/accounts` | Criar conta |
| GET | `/v1/accounts` | Listar contas |
| GET | `/v1/accounts/{id}` | Consultar conta |
| POST | `/v1/accounts/{id}/keys` | Cadastrar chave |
| GET | `/v1/accounts/{id}/keys` | Listar chaves |
| GET | `/v1/accounts/{id}/statement` | Consultar extrato |
| POST | `/v1/deposits` | Realizar depósito |
| POST | `/v1/transfers` | Realizar transferência |
| GET | `/v1/transfers/{id}` | Consultar transferência |
| POST | `/v1/transfers/{id}/refunds` | Solicitar devolução |
| POST | `/v1/webhook-endpoints` | Cadastrar webhook |

## Consistência financeira

Os valores são representados em centavos inteiros. A conta SYSTEM financia os depósitos fictícios e é a única conta autorizada a apresentar saldo negativo.

Cada movimento utiliza dois lançamentos de mesmo valor. A aplicação atualiza os saldos materializados, registra o ledger, a resposta idempotente e o evento do outbox em uma transação PostgreSQL. Os bloqueios são adquiridos em ordem fixa para controlar operações concorrentes.

Falhas anteriores ao commit provocam rollback. Após o commit, uma repetição idempotente permite recuperar o recibo. As devoluções criam novos movimentos, limitados ao valor restante da transferência original e ao prazo de 90 dias.

## Webhooks

O cadastro de um endpoint exige o escopo `webhooks:write` e um destino HTTPS válido. O segredo gerado é exibido uma única vez.

As notificações são assinadas com Standard Webhooks. O receptor deve validar a assinatura sobre o corpo original e deduplicar eventos pelo cabeçalho `webhook-id`.

Entregas malsucedidas recebem até cinco tentativas, com agendamento persistente. Após a última falha, a tarefa segue para a fila de falhas.

## Erros HTTP

As respostas de erro seguem o formato `application/problem+json`.

| Status | Significado |
| --- | --- |
| 400 | Entrada inválida |
| 401 | Credencial ou token inválido |
| 403 | Escopo insuficiente |
| 404 | Recurso indisponível |
| 409 | Operação em disputa |
| 422 | Restrição de negócio |
| 429 | Limite de requisições excedido |
| 500 | Erro interno |

## Testes e segurança

Com Docker ativo, instale as dependências e execute:

```sh
npx --yes pnpm@9.15.2 install --frozen-lockfile
npx --yes pnpm@9.15.2 check
npx --yes pnpm@9.15.2 test
```

Os testes incluem integração com PostgreSQL e RabbitMQ descartáveis, concorrência, idempotência, falhas transacionais e reconciliação.

A aplicação gera logs estruturados e propaga contexto de rastreamento com OpenTelemetry. Configure um coletor OTLP acessível para receber a telemetria.

O projeto destina-se à demonstração educacional. A revisão de segurança e a meta de desempenho permanecem pendentes para uso em produção.

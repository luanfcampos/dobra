# Medição local de desempenho

## Como repetir a medição

Na raiz do repositório, use Linux, Node 22.24.0, pnpm 9.15.2, Docker Compose,
OpenSSL, curl e k6 0.55.0 no PATH. Deixe a porta local 3000 livre e confira se
`.env.load-fixtures` está ausente. Execute uma rodada por vez.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
./load/run.sh
STABLE_SECONDS=180 ./load/run.sh
```

Cada chamada cria um projeto Compose `dobraload` com credenciais temporárias
e banco novo. O script gera 32 pares, alterna a direção por par, usa uma chave
de idempotência por pedido e transfere um centavo. As 64 contas começam com
100.000 centavos de saldo e o mesmo limite diário. O relay está ativo e não há
webhooks cadastrados. O OpenTelemetry permanece ativo sem coletor externo.
O limite de autenticação continua valendo e a carga usa um token emitido antes
do aquecimento.

O k6 aquece por 15 s a 50/s, espera 5 s e oferece 200/s com 100 usuários
virtuais pré-alocados e teto de 300. O marcador de início vem de
`exec.scenario.startTime`. O relatório usa os pontos de `http_reqs` com
status 201 para contar conclusões no intervalo fechado no início e aberto no fim.

| Campo | Como interpretar |
| --- | --- |
| `equivalent` | Todos os sucessos do cenário, inclusive tardios, divididos por sua duração programada. |
| `effective` | Conclusões no intervalo divididas por 60 s no perfil curto ou por 120 s entre os segundos 30 e 150 no sustentado. |
| `latency` e `successfulLatency` | p50, p95 e p99 em ms de todos os pedidos do cenário e dos sucessos, incluindo o encerramento. |
| `drainMs` | Tempo em ms da última resposta HTTP até a última marca de publicação no outbox, ou zero se já havia esvaziado. |

Repita cada perfil três vezes. Cada execução exige p95 da fase estável abaixo
de 150 ms, sem falhas, interrupções ou descartes nas duas fases. O perfil de
180 s exige ainda 24.000 conclusões nos 120 s centrais. Se a oferta exata
limitar a contagem nas bordas, repita três vezes com
`RATE=210 STABLE_SECONDS=180 ./load/run.sh` e registre essa oferta separadamente.

O script confere os saldos, os pares, os eventos, os recibos, a drenagem e a
fila de mensagens mortas. O número de transferências distintas deve coincidir
com as respostas 201 das duas fases. A reconciliação roda mesmo se o limiar
do k6 falhar. Os pontos e as contagens antes e depois da carga ficam no diretório
local `.env.load-<identificador>`, ignorado pelo Git. O encerramento remove
as credenciais de carga e preserva os volumes. Para reexaminar os resultados,
use o diretório indicado no início da execução.

```sh
dir='.env.load-<identificador>'
node --experimental-strip-types load/report.ts "$dir/points.ndjson" \
  --check "$dir/before.json" "$dir/after.json"
```

## Ambiente das medições históricas

| Item | Configuração |
| --- | --- |
| Aplicação | Node 22.12.0, Fastify 5.2.0, pool PostgreSQL de 10 conexões |
| Banco e broker | PostgreSQL 17.2, RabbitMQ 4.0.5 em nó único |
| Gerador | k6 0.55.0 no mesmo host |

A carga usa 32 pares de contas CUSTOMER, cada conta com saldo inicial de
100.000 centavos, limite diário de 100.000 e valor por transferência de um centavo.
As direções alternam por par. Cada requisição recebe uma chave de idempotência única.
A autenticação acontece antes da carga e mantém o limite padrão de pedidos de token.
A rota de transferências não possui limite de requisições específico.
O relay executa normalmente, sem endpoints de webhook cadastrados no cenário.
Não foi configurado um coletor OTLP externo.

## Procedimento e resultados

Após sete transferências no teste de fumaça, a medição usou 15 segundos a 50
requisições/s, seguidos de cinco segundos de intervalo e 60 segundos de chegada
constante a 200 requisições/s. O k6 permitiu até 300 VUs na fase estável.

| Resultado | Aquecimento | Janela estável |
| --- | ---: | ---: |
| Sucessos HTTP 201 | 751 | 10.730 |
| Falhas HTTP ou de rede | 0 | 0 |
| Iterações descartadas | 0 | 1.270 |
| p50 (ms) | 14,04 | 1.585,30 |
| p95 (ms) | 80,35 | 1.945,09 |
| p99 (ms) | 154,55 | 2.122,36 |
| Transferências concluídas por segundo de janela | 50,07 | 178,83 |

A duração total foi 81,7 segundos, incluindo aquecimento e encerramento das
requisições em trânsito. Foram 11.481 sucessos, com vazão média total de
140,47/s. As taxas por janela usam o número de conclusões atribuídas a cada
cenário dividido pela duração programada, incluindo conclusões durante
o período de encerramento.

A meta de 200 transferências concluídas/s e p95 inferior a 150 ms não foi atingida.
O k6 retornou código 99 pela violação do limiar de latência. O gerador atingiu 300
VUs e descartou iterações quando não havia VUs disponíveis. A causa específica
da latência no servidor não foi isolada. Não houve comparação após otimização.

## Integridade após a carga

O banco confirmou 11.488 transferências, incluindo sete do teste de fumaça,
64 depósitos, 23.104 lançamentos e 11.552 eventos. O acréscimo de 11.481
transferências coincidiu com o total de respostas 201 da medição.

| Invariante | Observado |
| --- | ---: |
| Contas com saldo divergente do ledger | 0 |
| Soma dos saldos em centavos | 0 |
| CUSTOMER com saldo negativo | 0 |
| Transferências com pares inconsistentes | 0 |

## Otimização da verificação de saldos

A adição de verificações contábeis no commit da transação introduziu consultas
que somavam repetidamente o histórico de cada conta. Uma nova medição
comparou essas verificações com uma versão que valida a cadeia de saldos
por meio do índice existente, incluindo os lançamentos vizinhos.

As duas execuções usaram bancos descartáveis, 32 pares de contas, o mesmo
aquecimento e a mesma janela de 60 segundos a 200 requisições/s.
Nenhuma delas teve falhas HTTP ou divergências contábeis.

| Métrica da janela estável | Antes da otimização | Depois da otimização |
| --- | ---: | ---: |
| Transferências concluídas | 6.736 | 9.005 |
| Vazão equivalente (transferências/s) | 112,27 | 150,08 |
| Iterações descartadas | 5.265 | 2.995 |
| p50 (ms) | 2.676,19 | 1.879,34 |
| p95 (ms) | 3.465,52 | 2.651,41 |
| p99 (ms) | 3.699,94 | 2.808,70 |
| Tempo médio por chamada da função de verificação (ms) | 1,98 | 0,33 |

O ganho de vazão foi de aproximadamente 34% em relação à referência com as
novas verificações financeiras. O custo médio da função caiu aproximadamente
83%. A meta de desempenho continua pendente. O gerador ainda atingiu o limite
de 300 VUs e descartou iterações. A causa de toda a latência restante não foi
isolada. A primeira medição deste documento usava uma implementação anterior
às verificações adicionais de saldo e serve como referência histórica separada.

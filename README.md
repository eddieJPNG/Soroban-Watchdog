# Soroban Watchdog

Backend Node.js/TypeScript que monitora um contrato Soroban deployado via [Caatinga](https://github.com/Dione-b/caatinga). Resolve o contract ID de `caatinga.artifacts.json` em tempo de execução (nunca hardcoded), indexa eventos com cursor persistido e deduplicação idempotente por `event_id`, detecta anomalias (falhas recorrentes e upgrades de contrato) e expõe o estado via `GET /status` e `GET /alerts`.

Construído para um bounty; escopo intencionalmente estreito — sem front-end, sem auth, sem multi-tenant, sem oráculos externos.

## Arquitetura

```
┌──────────────────────────────────────────────────────────────┐
│                     Soroban Watchdog (Node.js)               │
│                                                              │
│  ┌──────────────┐   ┌──────────────┐   ┌──────────────────┐  │
│  │ Artifact     │   │ Event Poller │   │ Anomaly Detector │  │
│  │ Resolver     │──▶│ (getEvents)  │──▶│ + Alert Sink     │  │
│  └──────┬───────┘   └──────┬───────┘   └────────┬─────────┘  │
│         │                  │                    │            │
│         ▼                  ▼                    ▼            │
│  caatinga.artifacts.json   SQLite              stdout/HTTP   │
│                            (cursor +          (/status)      │
│                             processed_events)               │
└──────────────────────────────────────────────────────────────┘
```

## Stack

- Node.js 20+ + TypeScript strict
- `@stellar/stellar-sdk` — Soroban RPC (`getEvents`)
- `node:sqlite` — SQLite síncrono embutido (sem dependência nativa externa)
- `zod` — validação de variáveis de ambiente
- `node:http` — servidor HTTP mínimo para `/status` e `/alerts`
- `tsx` — execução direta de TypeScript em dev

## Estrutura do repositório

```
soroban-watchdog/
├── caatinga.config.ts            # config do Caatinga (rede, contratos, RPC)
├── caatinga.artifacts.json       # gerado por `ctg deploy`; versionado
├── .env.example                  # placeholders de variáveis de ambiente
├── .gitignore                    # ignora .env, *.db, node_modules, dist
├── package.json
├── tsconfig.json
├── README.md
├── LICENSE
├── src/
│   ├── config.ts                 # carregamento e validação de env (zod)
│   ├── artifact-resolver.ts      # caatinga.artifacts.json -> contractId
│   ├── db.ts                     # SQLite: schema, transações, anomaly_state
│   ├── rpc.ts                    # getEvents com retry + backoff + jitter
│   ├── poller.ts                 # loop de polling, cursor, dedupe, detecção
│   ├── detector.ts               # falhas recorrentes + executable_update
│   ├── alerts.ts                 # log JSON estruturado + ring buffer
│   ├── status-server.ts          # GET /status, GET /alerts
│   └── index.ts                  # bootstrap
├── contracts/
│   └── target/                   # contrato Soroban de exemplo (ping + upgrade)
│       ├── Cargo.toml
│       └── src/lib.rs
├── docs/
│   ├── friction-log.md           # atritos encontrados com Caatinga
│   ├── demo-script.md            # roteiro do vídeo (≤ 3 min)
│   └── evidence/                 # placeholders de evidências (upgrade + falha)
└── .kilo/
    └── plans/                    # planos de implementação
```

## Requisitos

- Node.js 20+
- pnpm
- (Opcional) `ctg` (Caatinga CLI) para build/deploy do contrato
- (Opcional) `cargo` + target `wasm32v1-none` para build do contrato Rust

## Instalação

```bash
pnpm install
cp .env.example .env
# Edite .env se necessário (SOROBAN_RPC_URL, CONTRACT_NAME, etc.)
```

## Como executar

```bash
# Modo de desenvolvimento (tsx)
pnpm dev

# Build TypeScript
pnpm build

# Typecheck
pnpm typecheck
```

O watchdog:
1. Carrega as variáveis de ambiente e valida com zod.
2. Resolve o `contractId` de `caatinga.artifacts.json` (falha alto se ausente).
3. Abre o SQLite local (`watchdog.db`).
4. Inicia o servidor HTTP na porta configurada (`STATUS_PORT`, padrão 8080).
5. Inicia o loop de polling: consulta `getEvents` do RPC, insere eventos com `ON CONFLICT(event_id) DO NOTHING`, avança o cursor na mesma transação, executa detecção de anomalias apenas para eventos novos.

## Endpoints

### `GET /status`

Retorna o estado atual do watchdog:

```json
{
  "contractId": "C...",
  "lastCursor": "...",
  "lastLedger": 12345,
  "eventsProcessed": 42,
  "rpcFailureCount": 0,
  "lastRpcError": null,
  "anomalies": []
}
```

Campos:
- `contractId`: ID do contrato resolvido do artefato Caatinga.
- `lastCursor`: cursor da última página processada.
- `lastLedger`: último ledger processado.
- `eventsProcessed`: total de eventos inseridos no banco.
- `rpcFailureCount`: contador de falhas consecutivas do RPC.
- `lastRpcError`: última mensagem de erro do RPC (null se sem erro).
- `anomalies`: lista de anomalias ativas (falhas recorrentes, upgrades).

### `GET /alerts`

Retorna os últimos alertas emitidos (ring buffer, padrão 100):

```json
[
  {
    "id": "alert-...",
    "timestamp": "2026-...",
    "type": "recurring_failure",
    "severity": "critical",
    "message": "Falhas recorrentes detectadas: 5 eventos de falha em 5 min",
    "contractId": "C...",
    "details": { ... }
  }
]
```

## Variáveis de ambiente

Copie `.env.example` para `.env` e ajuste:

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `SOROBAN_RPC_URL` | `https://soroban-testnet.stellar.org` | Endpoint read-only do Soroban RPC |
| `CONTRACT_NAME` | `watchdog_target` | Nome lógico do contrato no artefato Caatinga |
| `POLL_INTERVAL_MS` | `5000` | Intervalo de polling em ms |
| `FAILURE_WINDOW_MIN` | `5` | Janela deslizante (min) para falhas recorrentes |
| `FAILURE_THRESHOLD` | `5` | Limiar de falhas na janela para disparar alerta |
| `FAILURE_TOPIC_PATTERNS` | `error,failed` | Padrões de tópico para identificar eventos de falha |
| `STATUS_PORT` | `8080` | Porta do servidor HTTP de status |

## Contrato de exemplo

Localizado em `contracts/target/`. É um contrato Soroban trivial em Rust:
- `init(admin)` — define o administrador.
- `ping()` — emite um evento `ping`.
- `upgrade(new_wasm_hash)` — atualiza o WASM do contrato (apenas admin).

Build do contrato:
```bash
cd contracts/target
cargo build --target wasm32v1-none --release
```

Deploy com Caatinga:
```bash
ctg build
ctg deploy
```

O `caatinga.artifacts.json` gerado é versionado no repositório.

## Idempotência

Qualquer página de eventos é processada em uma única transação SQLite:
1. `INSERT ... ON CONFLICT(event_id) DO NOTHING` — eventos duplicados são ignorados.
2. O cursor (`last_cursor`) só avança para eventos que foram efetivamente inseridos.
3. Se o RPC falhar, o cursor **não** avança; o próximo ciclo retenta a mesma janela.
4. O detector é executado apenas quando há novos inserts, garantindo que contadores de anomalia não sejam duplicados.

## Detecção de anomalias

### Regra 1: falhas recorrentes
Conta eventos cujo payload contenha os padrões configurados (`FAILURE_TOPIC_PATTERNS`, padrão: `error`, `failed`) dentro de uma janela deslizante (`FAILURE_WINDOW_MIN`, padrão 5 min). Se o contador atingir `FAILURE_THRESHOLD` (padrão 5), emite alerta de severidade `critical`.

### Regra 2: upgrade de contrato
Detecta eventos `executable_update`. Faz parse tolerante do payload para extrair executável antigo e novo. Emite alerta de severidade `info` e registra a mudança em `anomaly_state`. O watchdog continua rodando sem reinício.

## Sem segredos no repositório

O watchdog é **read-only**: apenas lê eventos do contrato via RPC. Não assina transações, não move fundos, não faz upgrade de contrato. Nenhuma chave privada é necessária. O arquivo `.env` é gitignorado; `.env.example` contém apenas placeholders.

## Nenhum contract ID hardcoded

O `contractId` é sempre resolvido de `caatinga.artifacts.json` em tempo de execução. Verificação:
```bash
grep -r "C[A-Z0-9]\{55\}" src/
```
deve retornar vazio.

## Logs

Todas as linhas de log são JSON single-line, compatíveis com `jq`:

```json
{"level":"info","event":"poller_started","contractId":"C...","pollIntervalMs":5000}
```

## Roteiro do vídeo

Veja `docs/demo-script.md` (≤ 3 min). As evidências de execução (upgrade + falha de RPC) vão em `docs/evidence/`.

## Friction log

Veja `docs/friction-log.md` para atritos encontrados com o Caatinga durante o desenvolvimento.

## Licença

MIT — veja `LICENSE`.

# System Design Document (SDD) — Soroban Watchdog

**Versão:** 1.0 (MVP para o bounty Caatinga / Lane B)  
**Escopo:** Backend de monitoramento de contratos Soroban que resolve contract IDs via artefatos Caatinga, sobrevive a upgrades e demonstra retry, idempotência e falha controlada.  
**Fora de escopo:** Dashboard complexo, machine learning, multi-tenant, integrações com pagamentos x402/MPP, oráculos externos, ou qualquer feature que não seja exigida pelo desafio.

---

## 1. Visão geral

O **Soroban Watchdog** é um serviço backend que:

1. **Descobre contratos** a partir do arquivo `caatinga.artifacts.json`, sem hardcodear `contractId`.
2. **Indexa eventos** do contrato alvo via `getEvents` do Soroban RPC, com **cursor persistido** e **deduplicação por `event_id`**.
3. **Detecta anomalias** simples e configuráveis: falhas recorrentes em transações e mudanças de executável (upgrade).
4. **Emite alertas** via log estruturado e endpoint HTTP de health/status.
5. **Continua operando** após um upgrade do contrato, porque o contract ID é estável e o novo executável é detectado por evento de sistema.
6. **Prova falha controlada** com retry exponencial, circuit breaker no RPC e comportamento idempotente em reentregas.

A paleta preto + verde neon é aplicada apenas na saída de terminal/CLI e no endpoint de status, sem impacto na lógica de negócio.

---

## 2. Princípios de design (alinhados ao bounty)

| Critério do bounty | Como o Watchdog atende |
|---|---|
| Deploy de contrato via Caatinga | Usar `ctg deploy` e versionar `caatinga.artifacts.json` no repositório. |
| Resolver contract ID pelo artefato | O serviço lê `caatinga.artifacts.json` em runtime e extrai `contractId` do contrato configurado. |
| Operação após upgrade | Contract ID não muda; o Watchdog detecta o evento `executable_update` e continua indexando. |
| Retry, idempotência e falha | Cursor transacional, `processed_events` com `event_id` único, retry exponencial no RPC. |
| Gestão de chaves sem segredo no repo | Apenas chave **read-only** para RPC; nenhuma chave de assinatura é necessária no MVP. |
| Backend executável | Serviço Node.js/TypeScript com `pnpm dev` e endpoint `/status`. |

---

## 3. Arquitetura

```
┌──────────────────────────────────────────────────────────────┐
│                     Soroban Watchdog (Node.js)                │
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

### 3.1. Componentes

**A. Artifact Resolver**

Responsabilidade: carregar `caatinga.artifacts.json` e resolver o `contractId` do contrato configurado por nome lógico.

- O arquivo é gerado pelo `ctg deploy` e gravado na raiz do projeto ou em `artifacts/`.
- O resolver lê o JSON, localiza a entrada do contrato pelo nome (ex.: `watchdog_target`) e retorna `contractId`.
- Se o arquivo não existir ou o contrato não for encontrado, o serviço falha na inicialização com erro claro, sem valores padrão hardcoded.
- **Nunca** há `contractId` literal no código-fonte.

**B. Event Poller**

Responsabilidade: buscar eventos do contrato alvo de forma incremental.

- Usa `getEvents` do Soroban RPC com `startLedger` e `cursor` (quando disponível).
- Persiste o cursor em SQLite na tabela `system_state` (`last_cursor`, `last_ledger`).
- Faz polling em intervalo configurável (ex.: 5 s).
- Cada página de eventos é processada em uma **transação SQLite única** que:
  1. insere eventos em `processed_events` com `event_id` único (idempotência);
  2. atualiza o cursor para o último evento efetivamente aplicado;
  3. comita tudo junto.
- Se o RPC falhar, o cursor **não avança**; o próximo ciclo retenta a mesma janela. Isso elimina a falha de “cursor avançou mas evento não foi processado”.

**C. Anomaly Detector**

Responsabilidade: transformar eventos brutos em sinais de anomalia.

MVP com duas regras:

1. **Falha recorrente:** contar eventos de falha (ex.: tópico `error` ou `failed`) do mesmo contrato em uma janela deslizante de N minutos. Se o contador exceder um limiar configurável, emitir alerta.
2. **Upgrade inesperado:** detectar eventos de sistema `executable_update` para o contract ID monitorado. O evento contém o executável antigo e o novo. O Detector registra a mudança e emite um alerta informativo, mas **não interrompe o poller**.

O Detector é stateless em relação ao cursor; seu estado (contadores, último executável conhecido) também é persistido em SQLite para sobreviver a restarts.

**D. Alert Sink**

Responsabilidade: emitir alertas de forma simples e auditável.

- **Log estruturado** em JSON no stdout (formato compatível com `jq`).
- **Endpoint HTTP** `GET /status` retorna:
  - contract ID resolvido;
  - cursor atual;
  - último ledger processado;
  - contadores de eventos;
  - anomalias ativas;
  - último erro de RPC (se houver).
- Opcional: `GET /alerts` retorna os últimos N alertas em memória/banco. Isso é suficiente como “emissão de alertas” para o MVP.

**E. Persistência**

SQLite (arquivo local) com três tabelas mínimas:

```sql
CREATE TABLE system_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE processed_events (
  event_id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL,
  ledger INTEGER NOT NULL,
  tx_index INTEGER NOT NULL,
  event_index INTEGER NOT NULL,
  payload TEXT NOT NULL,
  processed_at TEXT NOT NULL
);

CREATE TABLE anomaly_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

A chave de idempotência é `event_id` (que no Soroban RPC já é único por contrato/ledger/tx/evento). Em caso de reentrega, o `INSERT` com `ON CONFLICT DO NOTHING` garante que o evento não seja processado duas vezes, e a transação só avança o cursor se o insert afetou uma linha.

---

## 4. Fluxo de dados (passo a passo)

1. **Startup:** carregar config; resolver `contractId` via `caatinga.artifacts.json`; abrir SQLite; carregar cursor persistido (se existir).
2. **Ciclo de polling:**
   - Chamar `getEvents` com `startLedger` ou `cursor` persistido.
   - Para cada evento retornado:
     - Tentar `INSERT` em `processed_events` (`ON CONFLICT DO NOTHING`).
     - Se inseriu, passar o evento ao Anomaly Detector.
   - Ao final da página, atualizar `system_state.last_cursor` e `last_ledger` na **mesma transação** dos inserts.
3. **Detecção:** o Detector atualiza contadores e, se uma regra disparar, grava um alerta e emite log.
4. **Upgrade:** quando um evento `executable_update` aparece, o Detector registra o novo executável. O Poller continua usando o mesmo contract ID e o mesmo cursor, sem reinicialização.
5. **Falha de RPC:** exceção é capturada; cursor não avança; backoff exponencial (ex.: 1 s, 2 s, 4 s, …, máximo 30 s); métrica de erro exposta em `/status`.

---

## 5. Tratamento de erros, retry e idempotência

### 5.1. Retry

- **RPC getEvents:** retry com backoff exponencial + jitter, máximo de 5 tentativas por ciclo. Se todas falharem, o ciclo é abortado e o cursor permanece no último ponto seguro.
- **SQLite:** retry em `SQLITE_BUSY` com backoff curto. Transações são atômicas; falha no meio da transação faz rollback completo, então o cursor não avança indevidamente.

### 5.2. Idempotência

- A unidade de idempotência é o `event_id`.
- `INSERT ... ON CONFLICT (event_id) DO NOTHING` dentro da mesma transação que atualiza o cursor.
- Se um evento já foi processado (por reentrega do RPC ou replay após restart), o insert não afeta linhas; o cursor pode avançar porque o evento já está persistido.
- O Detector só é chamado quando o insert **afeta uma linha**, garantindo que contadores de anomalia não sejam incrementados duas vezes.

### 5.3. Evidência de falha

- Endpoint `/status` inclui `last_rpc_error` e `rpc_failure_count`.
- Logs incluem tentativas e motivo da falha.
- Para o vídeo demo: simular uma falha de RPC (ex.: apontar para URL inválida por alguns segundos), mostrar que o cursor não avança e que o serviço retoma quando o RPC volta.

---

## 6. Gestão de chaves

O MVP é **read-only**: o Watchdog apenas lê eventos e estado do contrato. Não assina transações, não move fundos, não faz upgrade.

- Nenhuma chave privada é necessária no backend.
- O RPC é público (testnet) ou usa uma chave de API de provedor, que deve ser fornecida via variável de ambiente e **nunca** commitada.
- O arquivo `caatinga.artifacts.json` contém apenas `contractId` e metadados públicos; pode ser versionado.
- O `README` documenta:
  - como configurar `SOROBAN_RPC_URL` sem segredo;
  - por que não há chave de assinatura no serviço;
  - como usar `.env.example` com placeholders e `.gitignore` para `.env`.

---

## 7. Demonstração de upgrade com o serviço rodando

Roteiro para o vídeo (máx. 3 min):

1. **Deploy inicial:** mostrar `ctg deploy` gerando `caatinga.artifacts.json` com o contract ID.
2. **Startup:** `pnpm dev`; `/status` mostra o contract ID resolvido e cursor inicial.
3. **Tráfego normal:** invocar o contrato algumas vezes; mostrar eventos sendo processados e contadores atualizados em `/status`.
4. **Upgrade:** executar a função `upgrade(new_wasm_hash)` no contrato (o novo WASM já foi instalado). O evento `executable_update` é emitido.
5. **Continuidade:** o Watchdog, sem reiniciar, detecta o evento, registra “executable changed” e continua processando eventos subsequentes com o mesmo contract ID. `/status` mostra o novo executável e o cursor avançando.
6. **Falha de RPC:** derrubar temporariamente o RPC ou apontar para URL inválida; mostrar que `rpc_failure_count` sobe e o cursor não avança. Restaurar o RPC; o serviço retoma do mesmo ponto sem perder eventos.

Isso cobre os critérios de upgrade, retry e idempotência de forma visual e objetiva.

---

## 8. Stack e estrutura do repositório

**Stack mínima:**

- Node.js 20 + TypeScript.
- `@stellar/stellar-sdk` para chamadas Soroban RPC e parsing de eventos.
- `better-sqlite3` para SQLite síncrono e transações simples.
- `zod` para validação de config/artefatos (opcional, mas ajuda na clareza).
- Nenhum framework HTTP pesado: `node:http` ou `express` mínimo para `/status`.

**Estrutura:**

```
soroban-watchdog/
├── caatinga.config.ts
├── caatinga.artifacts.json          # gerado pelo ctg deploy
├── .env.example
├── .gitignore
├── README.md
├── package.json
├── tsconfig.json
├── src/
│   ├── config.ts                    # carrega env + artifacts
│   ├── artifact-resolver.ts         # resolve contractId do JSON
│   ├── db.ts                        # SQLite, migrações, transações
│   ├── rpc.ts                       # wrapper getEvents com retry
│   ├── poller.ts                    # loop de polling + cursor
│   ├── detector.ts                  # regras de anomalia
│   ├── alerts.ts                    # log estruturado + /alerts
│   ├── status-server.ts             # GET /status
│   └── index.ts                     # bootstrap
├── contracts/
│   └── target/                      # contrato Soroban de exemplo
│       ├── Cargo.toml
│       └── src/lib.rs
└── docs/
    ├── friction-log.md              # Caatinga friction log
    └── demo-script.md
```

O contrato de exemplo pode ser trivial: um contrato que emite eventos `ping` e tem uma função `upgrade` protegida por admin. Isso é suficiente para gerar eventos e demonstrar upgrade.

---

## 9. Entregáveis mapeados

| Entregável do bounty | Onde está no projeto |
|---|---|
| Repositório público GitHub | Estrutura acima, com README completo. |
| Instruções de startup | `README.md`: `pnpm install`, `cp .env.example .env`, `pnpm dev`. |
| Config de deploy e artefatos | `caatinga.config.ts` + `caatinga.artifacts.json` versionado. |
| Demonstração de upgrade com serviço rodando | Seção 7 deste SDD + `docs/demo-script.md`. |
| Evidência de failure handling | `/status` com `rpc_failure_count` e logs; roteiro de falha no vídeo. |
| Vídeo demo ≤ 3 min | Roteiro da seção 7. |
| Caatinga friction log | `docs/friction-log.md`: registrar comandos, erros e workarounds do `ctg build/deploy`. |

---

## 10. Riscos e mitigações

| Risco | Mitigação |
|---|---|
| RPC não honra cursor em algumas implementações | O Poller usa `startLedger` como fallback e persiste o último ledger commitado; a idempotência por `event_id` protege contra reprocessamento. |
| Evento de upgrade pode ter formato diferente entre versões do SDK | O Detector faz parsing tolerante: procura tópicos que contenham `executable_update` e trata ausência de dados como “upgrade detectado, payload indisponível”. |
| SQLite não escala | Para o MVP de bounty, SQLite é suficiente; o design isola a persistência atrás de `db.ts`, permitindo troca futura sem alterar a lógica. |
| Falta de eventos em testnet | O contrato de exemplo emite eventos sob demanda; o Poller tem timeout e backoff para redes silenciosas. |

---

Este SDD mantém o escopo estritamente alinhado aos critérios do bounty: **resolver contract ID por artefato, sobreviver a upgrade, provar idempotência/retry e documentar chaves sem segredo**. O “Watchdog” é, na prática, um indexer de eventos com detecção simples de anomalias — o que maximiza a confiabilidade demonstrável sem extrapolar o que o desafio pede.
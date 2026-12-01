# Plano de Implementação — Soroban Watchdog (Sprints 0–2 apenas)

**Base:** AGENTS.md, docs/SDD.md, docs/PLAN.md. Repositório sem código-fonte ainda (apenas docs, assets, .gitignore).

## Escopo deste plano (exclusivo)
Apenas **Sprint 0**, **Sprint 1** e **Sprint 2**. Não inclui detector, alertas, `/status`, upgrade nem evidências de falha (essas são Sprints 3+ e estão fora de escopo deste plano).

## Restrições (não negociáveis)
- Nenhum `contractId` hardcoded (`grep -r "C[A-Z0-9]{55}" src/` deve retornar vazio).
- Sem secrets no repo; `.env` gitignored, `.env.example` com placeholders; apenas RPC read-only.
- Sem front-end; logs JSON single-line.
- Idempotência: `INSERT ... ON CONFLICT (event_id) DO NOTHING` e atualização de cursor na **mesma** transação SQLite; cursor nunca avança em página com falha.

## Stack e convenções
- Node 20 + TypeScript strict + pnpm.
- `@stellar/stellar-sdk` (RPC/getEvents), `better-sqlite3` (SQLite síncrono), `zod` (validação de env/artefato).
- Logs: single-line JSON (`{"level":"info","event":"...",...}`).
- Sem `any` sem comentário.

## Estrutura alvo (Sprints 0–2)
```
caatinga.config.ts
caatinga.artifacts.json   # gerado por `ctg deploy`; versionado
.env.example
.gitignore
package.json
tsconfig.json
src/
  config.ts            # env (SOROBAN_RPC_URL, CONTRACT_NAME, intervalo) + zod
  artifact-resolver.ts # caatinga.artifacts.json -> contractId (falha alto se ausente)
  db.ts                # better-sqlite3: system_state, processed_events; transações + retry SQLITE_BUSY
  rpc.ts               # getEvents wrapper: retry exponencial + jitter, RpcError com retryable
  poller.ts            # loop cursor/startLedger; página em transação única (insert + cursor)
  index.ts             # bootstrap (apenas resolve ID e loga, inicia poller)
contracts/target/      # contrato exemplo: ping() com evento + upgrade() protegido por admin
docs/
  friction-log.md      # início (apenas itens do Sprint 0)
```

## Sprint 0 — Fundação e deploy Caatinga

Tarefas:
1. Criar `contracts/target/` com contrato Soroban trivial: `ping()` emite evento; `upgrade(new_wasm_hash)` protegido por admin.
2. Criar `caatinga.config.ts`.
3. Rodar `ctg build` + `ctg deploy` em testnet.
4. Versionar `caatinga.artifacts.json` (contém `contractId` correto).
5. Criar `docs/friction-log.md` com as primeiras entradas (comandos, erros, workarounds do `ctg`).

Critério de aceite:
- Contrato deployado em testnet; `ping()` invocável e evento visível via RPC.
- `caatinga.artifacts.json` contém o `contractId` correto.
- Friction log com pelo menos 3 entradas.

Risco/fallback: se `ctg deploy` falhar, documentar o erro no friction log e usar `soroban-cli` como workaround temporário, mantendo o artefato no formato Caatinga.

## Sprint 1 — Núcleo de persistência e resolução de artefato

Tarefas:
1. Criar `package.json`, `tsconfig.json`, `.gitignore` (ignorar `.env`, `*.db`, WAL/SHM), `.env.example` com placeholders (`SOROBAN_RPC_URL`, `CONTRACT_NAME`, `POLL_INTERVAL_MS`).
2. Implementar `src/config.ts`: carregar env e validar com zod (`SOROBAN_RPC_URL` URL válida, `CONTRACT_NAME` string não vazia, `POLL_INTERVAL_MS` número opcional default 5000).
3. Implementar `src/artifact-resolver.ts`: ler `caatinga.artifacts.json`, localizar contrato pelo nome lógico (`CONTRACT_NAME`), retornar `contractId`. Se arquivo não existir ou contrato não for encontrado, lançar erro explícito e process.exit com código ≠ 0. Sem defaults; falha deve ser alta.
4. Implementar `src/db.ts`: SQLite com tabelas `system_state` (key/value) e `processed_events` (event_id PK, contract_id, ledger, tx_index, event_index, payload, processed_at); funções de transação; retry curto em `SQLITE_BUSY`.
5. Implementar `src/index.ts`: bootstrap — carrega config, resolve `contractId` via artefato, abre DB, loga o contract ID resolvido (JSON single-line) e inicia o poller.

Critério de aceite:
- `pnpm dev` inicia, resolve o contract ID do artefato e loga o ID.
- Erro explícito e exit code ≠ 0 se o artefato não existir ou o contrato não for encontrado.
- Nenhum `contractId` literal no código (`grep -r "C[A-Z0-9]{55}" src/` limpo).

## Sprint 2 — Poller idempotente

Tarefas:
1. Implementar `src/rpc.ts`: wrapper de `getEvents` com retry exponencial + jitter, limite de tentativas (máx. 5 por ciclo), classificação de erro (`RpcError` com `retryable: boolean`). Em falha de RPC, lançar `RpcError`; o cursor **não** deve avançar.
2. Implementar `src/poller.ts`: loop com `startLedger`/`cursor` persistido em `system_state`; por página, **uma transação SQLite** que:
   - insere eventos em `processed_events` com `event_id` único (`ON CONFLICT (event_id) DO NOTHING`);
   - atualiza o cursor para o último evento efetivamente aplicado;
   - comita tudo junto.
   - Se o RPC falhar, o cursor não avança; o próximo ciclo retenta a mesma janela.
   - Persistir `last_cursor` / `last_ledger` em `system_state`.
   - O Detector (Sprint 3) não é chamado aqui (fora de escopo).
3. Integrar `poller.ts` em `src/index.ts`.

Critério de aceite:
- Eventos do contrato são inseridos uma única vez mesmo com replay (testar rodando duas vezes e reenviando a mesma página).
- Cursor não avança quando `getEvents` falha; retoma do mesmo ponto ao voltar.
- Matar o processo no meio de uma página → reinício não perde nem duplica evento.

## Critérios de aceite principais (Sprints 0–2)
- `caatinga.artifacts.json` contém o `contractId` correto; serviço nunca hardcoda IDs.
- `pnpm dev` resolve o contract ID e loga; erro explícito e exit ≠ 0 se artefato/contrato faltar.
- Replay de mesma página → zero linhas duplicadas, cursor idempotente.
- Cursor não avança em falha de RPC; retoma do mesmo ponto.
- Restart não perde nem duplica evento.

## Riscos
- `ctg deploy` pode falhar em testnet → fallback temporário `soroban-cli` mantendo formato Caatinga (documentar no friction-log).
- RPC pode não honrar cursor → fallback `startLedger` + idempotência por `event_id`.
- `better-sqlite3` requer compilação nativa; garantir build tools no ambiente.

## Validação
- `pnpm typecheck` (`tsc --noEmit`), `pnpm build` (`tsc`), `pnpm lint` (eslint, se configurado).
- Teste de idempotência: replay da mesma página duas vezes → zero linhas duplicadas, cursor idempotente.
- Teste de `rpc.ts`: sequência de backoff e máximo de tentativas com cliente mockado.
- `grep -r "C[A-Z0-9]{55}" src/` retorna vazio.

## Próxima ação recomendada
Executar Sprint 0: criar contrato de exemplo, configurar Caatinga, fazer `ctg build/deploy` e commitar `caatinga.artifacts.json`.
# Plano de Implementação por Sprints — Soroban Watchdog

**Janela:** 30/nov/2026 (seg) → 07/dez/2026 (seg) 20:00  
**Estratégia:** construir de baixo para cima, na ordem de dependência técnica, com o núcleo (poller idempotente) pronto antes das features de detecção; documentação e vídeo no fim, mas com o *friction log* alimentado desde o Sprint 0.

---

## Sprint 0 — Fundação e deploy Caatinga
**Dia:** 30/nov (seg) — manhã/tarde  
**Objetivo:** ter repositório, contrato de exemplo e artefato Caatinga gerado, antes de qualquer código de backend.

**Tarefas**
- Criar repo público `soroban-watchdog`, licença, `.gitignore`, `README` esqueleto.
- Escrever contrato Soroban trivial (`ping()` emite evento; `upgrade(new_wasm_hash)` protegido por admin).
- Configurar `caatinga.config.ts` e rodar `ctg build` + `ctg deploy` em testnet.
- Versionar `caatinga.artifacts.json` e registrar o contract ID obtido.
- Iniciar `docs/friction-log.md` com os primeiros atritos do `ctg` (comandos, erros, workarounds).

**Aceite**
- Contrato deployado em testnet; `ping()` invocável e evento visível via RPC.
- `caatinga.artifacts.json` contém o `contractId` correto.
- Friction log com pelo menos 3 entradas.

**Risco/fallback:** se `ctg deploy` falhar, documentar o erro no friction log e usar `soroban-cli` como workaround **temporário**, mantendo o artefato no formato Caatinga.

---

## Sprint 1 — Núcleo de persistência e resolução de artefato
**Dia:** 01/dez (ter)  
**Objetivo:** o serviço sobe, lê o artefato, resolve o contract ID e tem banco pronto. Nenhuma chamada de rede ainda.

**Tarefas**
- Bootstrap Node 20 + TypeScript + `pnpm`.
- `config.ts`: carregar env (`SOROBAN_RPC_URL`, `CONTRACT_NAME`, intervalo) + validar com `zod`.
- `artifact-resolver.ts`: ler `caatinga.artifacts.json`, resolver `contractId` por nome; falhar alto se ausente.
- `db.ts`: SQLite (`better-sqlite3`) com tabelas `system_state`, `processed_events`, `anomaly_state`; funções de transação.
- `.env.example` + `README` parcial (como rodar sem segredo).

**Aceite**
- `pnpm dev` inicia, resolve o contract ID do artefato e loga o ID.
- Erro explícito e exit code ≠ 0 se o artefato não existir ou o contrato não for encontrado.
- Nenhuma ocorrência de contract ID literal no código (`grep` limpo).

**Depende de:** Sprint 0.

---

## Sprint 2 — Poller idempotente (o coração do bounty)
**Dia:** 02/dez (qua)  
**Objetivo:** loop de `getEvents` com cursor transacional e dedupe por `event_id`. Aqui se prova retry + idempotência.

**Tarefas**
- `rpc.ts`: wrapper de `getEvents` com backoff exponencial + jitter, limite de tentativas, classificação de erro.
- `poller.ts`: loop com `startLedger`/`cursor`; por página, **uma transação** que insere eventos (`ON CONFLICT (event_id) DO NOTHING`) e atualiza cursor/ledger.
- Persistir `last_cursor` / `last_ledger` em `system_state`.
- Métrica de falhas de RPC exposta para o `/status` (ainda sem servidor HTTP).

**Aceite**
- Eventos do contrato são inseridos uma única vez mesmo com replay (testar rodando duas vezes e reenviando a mesma página).
- Cursor não avança quando `getEvents` falha; retoma do mesmo ponto ao voltar.
- Teste manual: matar o processo no meio de uma página → reinício não perde nem duplica evento.

**Depende de:** Sprint 1.

---

## Sprint 3 — Detector, alertas e `/status`
**Dia:** 03/dez (qui)  
**Objetivo:** transformar eventos em sinais e expor estado observável.

**Tarefas**
- `detector.ts`:
  - Regra 1: falhas recorrentes (janela deslizante N min, limiar configurável) usando `anomaly_state`.
  - Regra 2: upgrade — parse tolerante de `executable_update`; registrar executável antigo/novo.
  - Só chamado quando o insert afeta linha (garantia de idempotência dos contadores).
- `alerts.ts`: log estruturado JSON + buffer de últimos N alertas.
- `status-server.ts`: `GET /status` (contract ID, cursor, ledger, contadores, anomalias, `rpc_failure_count`, `last_rpc_error`) e `GET /alerts`.
- Tema visual preto/verde neon **apenas** na saída de log e no `/status` (sem acoplar à lógica).

**Aceite**
- `/status` reflete o estado real em tempo real.
- Disparar 5 eventos de falha no contrato → alerta emitido após limiar.
- Logs em JSON válidos (`| jq .`).

**Depende de:** Sprint 2.

---

## Sprint 4 — Upgrade + falha controlada (a prova exigida)
**Dia:** 04/dez (sex)  
**Objetivo:** produzir as duas evidências mais avaliadas: continuidade após upgrade e comportamento sob falha.

**Tarefas**
- Roteiro de upgrade: instalar novo WASM, chamar `upgrade()`, confirmar evento `executable_update` no Watchdog **sem reiniciar o serviço**.
- Roteiro de falha: apontar `SOROBAN_RPC_URL` para endpoint inválido por ~30 s; observar `rpc_failure_count` subir e cursor congelar; restaurar e confirmar retomada sem gap.
- Gravar logs/prints dessas duas execuções como evidência em `docs/evidence/`.
- Congelar `docs/demo-script.md` com o roteiro do vídeo (≤3 min).

**Aceite**
- Upgrade detectado e serviço segue processando eventos pós-upgrade.
- Falha simulada documentada com antes/depois do cursor.
- Script do vídeo cronometrado abaixo de 3 min.

**Depende de:** Sprint 3.

---

## Sprint 5 — Empacotamento, documentação e submissão
**Dia:** 05–06/dez (sáb/dom) — manhã: docs; tarde: gravação  
**Objetivo:** fechar entregáveis e submeter.

**Tarefas**
- `README` final: startup, config, gestão de chaves sem segredo, arquitetura resumida, links.
- Finalizar `docs/friction-log.md` (consolidar atritos do Caatinga).
- Gravar vídeo demo (≤3 min) seguindo `demo-script.md`: deploy → startup → tráfego → upgrade → falha → retomada.
- Upload do vídeo (YouTube unlisted/Loom) + link no README.
- Checklist final contra os critérios do bounty.

**Aceite**
- Repositório público com README e artefatos versionados.
- Vídeo disponível e linkado.
- Friction log completo.
- Submissão enviada com **Repository** + **Video demo**.

**Depende de:** Sprints 0–4.

---

## Sprint 6 — Buffer e submissão antecipada
**Dia:** 07/dez (seg) — até 20:00  
**Objetivo:** margem para imprevistos e envio com folga.

**Tarefas**
- Corrigir qualquer gap encontrado na revisão final.
- Reexecutar o roteiro do vídeo uma vez em ambiente limpo (garantir reprodutibilidade).
- **Submeter até 18:00**, deixando 2 h de margem antes do fechamento.

**Aceite**
- Submissão confirmada na plataforma antes de 18:00.

---

## Mapa de dependências

```
S0 deploy ─▶ S1 artefato+DB ─▶ S2 poller idempotente ─▶ S3 detector+/status ─▶ S4 upgrade+falha ─▶ S5 docs+vídeo ─▶ S6 buffer
```

**Regra de ouro do plano:** se algum sprint atrasar, **cortar escopo para baixo**, nunca o núcleo. Em ordem de prioridade de corte: (1) segunda regra de anomalia, (2) `GET /alerts`, (3) polimento visual neon. Os critérios eliminatórios — artefato, upgrade, idempotência, retry, chaves — não são negociáveis e ficam concentrados nos Sprints 1–4, que têm a maior folga no calendário.
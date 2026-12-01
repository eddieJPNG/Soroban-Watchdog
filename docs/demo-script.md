# Roteiro do Vídeo Demo — Soroban Watchdog (≤ 3 min)

**Objetivo:** demonstrar os critérios do bounty: resolução de contract ID por artefato Caatinga, indexação idempotente, sobrevivência a upgrade de contrato, retry/backoff em falha de RPC, e endpoint `/status`.

---

## Roteiro (tempo total: ~180 s)

| # | Etapa | Ação | Esperado | Tempo |
|---|-------|------|----------|-------|
| 1 | **Intro** | Apresentar o repositório e o contrato Soroban de exemplo (`ping` + `upgrade`). | Título do vídeo, contrato visível. | 15 s |
| 2 | **Deploy Caatinga** | `ctg build` + `ctg deploy` em testnet. Mostrar `caatinga.artifacts.json` gerado com `contractId`. | Artefato versionado, contractId visível. | 30 s |
| 3 | **Startup** | `cp .env.example .env` + `pnpm dev`. Watchdog resolve o contract ID do artefato e loga. | Log JSON com `contract_resolved` e o ID. | 15 s |
| 4 | **Tráfego normal** | Invocar `ping()` no contrato algumas vezes. Mostrar `/status` com `eventsProcessed` subindo e `lastCursor` avançando. | Eventos processados, cursor avançando. | 30 s |
| 5 | **Idempotência** | Reenviar a mesma página de eventos (ou reiniciar o watchdog). Confirmar que não há duplicação de eventos. | `eventsInserted: 0` no replay, cursor idempotente. | 20 s |
| 6 | **Upgrade** | Instalar novo WASM, chamar `upgrade()`. Confirmar alerta `executable_update` no stdout e `/status` sem reiniciar o serviço. | Alerta emitido, serviço continua processando. | 30 s |
| 7 | **Falha de RPC** | Apontar `SOROBAN_RPC_URL` para endpoint inválido por ~30 s. Mostrar `rpcFailureCount` subindo e `lastCursor` congelado. | Cursor não avança durante a falha. | 30 s |
| 8 | **Retomada** | Restaurar `SOROBAN_RPC_URL`. Confirmar que o watchdog retoma do mesmo cursor sem gap. | Retomada sem perda de eventos. | 10 s |
| 9 | **Encerramento** | Mostrar `/alerts` com os alertas emitidos. Resumo dos critérios atendidos. | Alertas visíveis, conclusão. | 10 s |

**Total estimado: 180 s (3 min)**

---

## Comandos usados no vídeo

```bash
# Build e deploy do contrato
ctg build
ctg deploy

# Configuração do watchdog
cp .env.example .env
pnpm dev

# Invocação do contrato (exemplo)
soroban-cli invoke --contract-id <CONTRACT_ID> -- ping

# Consulta ao status
curl http://localhost:8080/status | jq .
curl http://localhost:8080/alerts | jq .
```

---

## Critérios do bounty cobertos

- [x] Contrato deployado via Caatinga; `caatinga.artifacts.json` versionado
- [x] Contract ID resolvido do artefato (não hardcoded)
- [x] Indexação idempotente (`ON CONFLICT DO NOTHING`)
- [x] Cursor persistido (não avança em falha)
- [x] Sobrevive a upgrade de contrato (mesmo contractId)
- [x] Retry com backoff exponencial + jitter
- [x] Endpoint `/status` e `/alerts`
- [x] Logs JSON estruturados
- [x] Sem chaves de assinatura no repositório

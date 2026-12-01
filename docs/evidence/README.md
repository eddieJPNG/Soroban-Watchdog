# Evidências — Soroban Watchdog

Este diretório contém os registros de execução das duas provas exigidas pelo bounty:

1. **Continuidade após upgrade de contrato** — serviço rodando sem reinício, detectando evento `executable_update` e continuando a indexar eventos.
2. **Falha controlada de RPC** — endpoint inválido por ~30 s, `rpc_failure_count` subindo, cursor congelado, retomada sem gap ao restaurar.

## 1. Upgrade de contrato (executar em ambiente com contrato deployado)

### Passo a passo

1. Iniciar o watchdog: `pnpm dev`
2. Confirmar `/status` mostra `contractId` resolvido e `lastCursor` inicial.
3. Invocar `upgrade(new_wasm_hash)` no contrato via `soroban-cli` ou Caatinga.
4. Confirmar no stdout do watchdog o log de alerta `executable_update` (tipo `executable_update`, severidade `info`).
5. Confirmar `/status` continua mostrando `lastCursor` avançando após o upgrade.
6. Invocar `ping()` novamente e confirmar novo evento processado.

### Arquivos de evidência (preencher após execução real)

- `upgrade-before.txt` — output de `/status` antes do upgrade
- `upgrade-after.txt` — output de `/status` após o upgrade
- `upgrade-stdout.txt` — trecho do stdout com o alerta de `executable_update`

## 2. Falha controlada de RPC (executar em ambiente com contrato deployado)

### Passo a passo

1. Iniciar o watchdog com `SOROBAN_RPC_URL` apontando para endpoint válido.
2. Confirmar `/status` mostra `rpcFailureCount: 0` e `lastCursor` avançando.
3. Alterar `SOROBAN_RPC_URL` para endpoint inválido (ex.: `http://localhost:1`) e reiniciar o watchdog (ou manter rodando se o cliente permitir reconfiguração).
4. Aguardar ~30 s.
5. Confirmar `/status` mostra `rpcFailureCount` > 0 e `lastCursor` congelado (não avançou).
6. Restaurar `SOROBAN_RPC_URL` para endpoint válido e reiniciar o watchdog.
7. Confirmar `lastCursor` retoma do mesmo ponto sem gap de eventos.

### Arquivos de evidência (preencher após execução real)

- `failure-before.txt` — output de `/status` antes da falha
- `failure-during.txt` — output de `/status` durante a falha (rpcFailureCount > 0, cursor congelado)
- `failure-after.txt` — output de `/status` após restauração (retomada sem gap)
- `failure-stdout.txt` — trecho do stdout com logs de `rpc_failure`

## Nota

Os arquivos acima são placeholders. Substitua por capturas reais após executar os roteiros em um ambiente com contrato Soroban deployado em testnet.

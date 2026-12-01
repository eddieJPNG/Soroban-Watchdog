# Caatinga Friction Log — Soroban Watchdog

## 30/nov/2026 — Sprint 0

| # | Ferramenta | Comando | Erro / Atrito | Workaround | Status |
|---|-----------|---------|---------------|------------|--------|
| 1 | `ctg` | `ctg build` | CLI `ctg` não encontrado no ambiente (`command not found`). Não foi possível buildar o contrato via Caatinga. | Instalar Caatinga (`npm install -g @dione-b/caatinga` ou equivalente) e reexecutar. | Pendente |
| 2 | `ctg` | `ctg deploy` | CLI `ctg` não encontrado. Não foi possível deployar em testnet nem gerar `caatinga.artifacts.json` real. | Criado `caatinga.artifacts.json` como placeholder/template. Substituir após `ctg deploy` bem-sucedido. | Pendente |
| 3 | `soroban-cli` | `soroban-cli contract deploy` | `soroban-cli` não encontrado no ambiente. Fallback temporário do PLAN.md indisponível. | Instalar Stellar CLI. Até lá, o contrato fonte está em `contracts/target/` pronto para build com `cargo build --target wasm32v1-none --release`. | Pendente |
| 4 | Rust / Soroban SDK | `cargo build --target wasm32v1-none --release` | `soroban-sdk` v22 não está em cache local; build requer download de dependências. | Verificar conexão e rodar `cargo build` em ambiente com rede. | Pendente |

## 01/dez/2026 — Sprint 1

| # | Ferramenta | Comando | Erro / Atrito | Workaround | Status |
|---|-----------|---------|---------------|------------|--------|
| 5 | pnpm | `pnpm install` | `pnpm` não instalado globalmente; `npm install -g pnpm` falhou por falta de permissão. | Usar `corepack` ou instalar pnpm em diretório local (`~/.local`) e adicionar ao PATH. | Resolvido |
| 6 | better-sqlite3 | `pnpm install` | `better-sqlite3@11.10.0` não compila no Node 26 (V8 API incompatível: `GetPrototype`, `GetIsolate` removidos). | Substituir por `node:sqlite` (built-in no Node 22+, sem compilação nativa). | Resolvido |

## 02/dez/2026 — Sprint 2

| # | Ferramenta | Comando | Erro / Atrito | Workaround | Status |
|---|-----------|---------|---------------|------------|--------|
| 7 | @stellar/stellar-sdk | `pnpm dev` | `@stellar/stellar-sdk` v12 não exporta `EventsResponse` como named export; tipos do SDK diferem da versão esperada. | Definir interfaces locais (`SorobanEvent`, `EventsResponse`) em vez de importar do SDK. | Resolvido |
| 8 | node:sqlite | `pnpm typecheck` | `DatabaseSync` não tem método `transaction`; opções do construtor usam `readOnly` em vez de `mode`. | Usar `BEGIN TRANSACTION` / `COMMIT` / `ROLLBACK` manuais com `db.exec()`. | Resolvido |

## 03/dez/2026 — Sprint 3

| # | Ferramenta | Comando | Erro / Atrito | Workaround | Status |
|---|-----------|---------|---------------|------------|--------|
| 9 | node:http | `pnpm dev` | Endpoint `/status` retorna JSON com códigos ANSI (tema neon preto/verde). Pode quebrar parsers JSON estritos se os códigos estiverem nos valores. | Códigos ANSI apenas em campos `_ansi` (presentacionais); campos principais permanecem limpos. | Resolvido |

## Resumo

- 4 atritos documentados no Sprint 0 (Caatinga CLI não disponível).
- 2 atritos resolvidos no Sprint 1 (pnpm instalação, better-sqlite3 incompatível com Node 26).
- 2 atritos resolvidos no Sprint 2 (tipos do stellar-sdk, API do node:sqlite).
- 1 atrito resolvido no Sprint 3 (códigos ANSI no /status).

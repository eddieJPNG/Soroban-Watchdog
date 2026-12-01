import fs from 'node:fs';
import path from 'node:path';

export interface ArtifactContract {
  name: string;
  contractId: string;
  wasmHash: string;
  deployedAt: string | null;
}

export interface CaatingaArtifacts {
  version: string;
  generatedBy: string;
  network: string;
  contracts: Record<string, ArtifactContract>;
}

export class ArtifactResolverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArtifactResolverError';
  }
}

const DEFAULT_ARTIFACTS_PATH = path.resolve(process.cwd(), 'caatinga.artifacts.json');

export function resolveContractId(
  contractName: string,
  artifactsPath: string = DEFAULT_ARTIFACTS_PATH,
): string {
  if (!fs.existsSync(artifactsPath)) {
    throw new ArtifactResolverError(
      `Artefato Caatinga não encontrado em ${artifactsPath}. Rode \`ctg deploy\` para gerar caatinga.artifacts.json antes de iniciar o watchdog.`,
    );
  }

  let raw: string;
  try {
    raw = fs.readFileSync(artifactsPath, 'utf-8');
  } catch (err) {
    throw new ArtifactResolverError(
      `Não foi possível ler ${artifactsPath}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  let artifacts: CaatingaArtifacts;
  try {
    artifacts = JSON.parse(raw) as CaatingaArtifacts;
  } catch (err) {
    throw new ArtifactResolverError(
      `${artifactsPath} não é um JSON válido: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const contract = Object.values(artifacts.contracts).find((c) => c.name === contractName);
  if (!contract) {
    throw new ArtifactResolverError(
      `Contrato "${contractName}" não encontrado em ${artifactsPath}. Contratos disponíveis: ${Object.values(artifacts.contracts).map((c) => c.name).join(', ') || 'nenhum'}.`,
    );
  }

  if (!contract.contractId) {
    throw new ArtifactResolverError(
      `Contrato "${contractName}" encontrado em ${artifactsPath} mas sem contractId preenchido. Execute \`ctg deploy\` para popular o artefato.`,
    );
  }

  return contract.contractId;
}

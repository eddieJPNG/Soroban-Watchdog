import path from 'node:path';
import { loadConfig } from './config.js';
import { resolveContractId, ArtifactResolverError } from './artifact-resolver.js';
import { WatchdogDB } from './db.js';
import { RpcClient } from './rpc.js';
import { Poller } from './poller.js';
import { AnomalyDetector } from './detector.js';
import { AlertSink } from './alerts.js';
import { StatusServer, StatusProvider } from './status-server.js';

async function main(): Promise<void> {
  const config = loadConfig();

  let contractId: string;
  try {
    contractId = resolveContractId(config.CONTRACT_NAME);
  } catch (err) {
    const resolverErr = err as ArtifactResolverError;
    console.error(
      JSON.stringify({
        level: 'fatal',
        event: 'artifact_resolution_failed',
        message: resolverErr.message,
      }),
    );
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      level: 'info',
      event: 'contract_resolved',
      contractId,
      contractName: config.CONTRACT_NAME,
    }),
  );

  const dbPath = path.resolve(process.cwd(), 'watchdog.db');
  const db = new WatchdogDB(dbPath);

  const rpc = new RpcClient(config.SOROBAN_RPC_URL);
  const detector = new AnomalyDetector(db, {
    failureWindowMin: config.FAILURE_WINDOW_MIN,
    failureThreshold: config.FAILURE_THRESHOLD,
    failureTopicPatterns: config.FAILURE_TOPIC_PATTERNS,
  });
  const alertSink = new AlertSink(100);

  const statusProvider: StatusProvider = {
    getStatus: async (): Promise<StatusServerStatus> => {
      const state = db.getSystemState();
      const eventsProcessed = db.getEventsCount();
      const anomalies: string[] = [];

      // Check for active recurring failure anomaly
      const failureTimestamps = db.getFailureTimestamps(contractId);
      if (failureTimestamps.length >= config.FAILURE_THRESHOLD) {
        anomalies.push(
          `recurring_failure:${failureTimestamps.length} events in ${config.FAILURE_WINDOW_MIN} min`,
        );
      }

      // Check for executable upgrade anomaly
      const execInfo = db.getExecutableInfo(contractId);
      if (execInfo) {
        anomalies.push(
          `executable_update:${execInfo.oldExec ?? 'unknown'} -> ${execInfo.newExec}`,
        );
      }

      return {
        contractId,
        lastCursor: state.last_cursor,
        lastLedger: state.last_ledger,
        eventsProcessed,
        rpcFailureCount: state.rpc_failure_count,
        lastRpcError: state.last_rpc_error,
        anomalies,
      };
    },
    getAlerts: () => alertSink.getAll(),
  };

  const statusServer = new StatusServer(config.STATUS_PORT, statusProvider);
  await statusServer.start();

  const poller = new Poller({ db, rpc, config, contractId, detector, alertSink });

  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM'];
  for (const sig of signals) {
    process.on(sig, () => {
      console.log(JSON.stringify({ level: 'info', event: 'shutdown_signal', signal: sig }));
      poller.stop();
      statusServer.stop();
      db.close();
      process.exit(0);
    });
  }

  await poller.start();
}

interface StatusServerStatus {
  contractId: string;
  lastCursor: string | null;
  lastLedger: number | null;
  eventsProcessed: number;
  rpcFailureCount: number;
  lastRpcError: string | null;
  anomalies: string[];
}

main().catch((err) => {
  console.error(
    JSON.stringify({
      level: 'fatal',
      event: 'unhandled_error',
      message: err instanceof Error ? err.message : String(err),
    }),
  );
  process.exit(1);
});

import { WatchdogDB, ProcessedEvent } from './db.js';
import { RpcClient, RpcError, GetEventsOptions } from './rpc.js';
import { Config } from './config.js';
import { AnomalyDetector } from './detector.js';
import { AlertSink } from './alerts.js';

export interface PollerDeps {
  db: WatchdogDB;
  rpc: RpcClient;
  config: Config;
  contractId: string;
  detector: AnomalyDetector;
  alertSink: AlertSink;
}

export class Poller {
  private db: WatchdogDB;
  private rpc: RpcClient;
  private config: Config;
  private contractId: string;
  private detector: AnomalyDetector;
  private alertSink: AlertSink;
  private running = false;

  constructor(deps: PollerDeps) {
    this.db = deps.db;
    this.rpc = deps.rpc;
    this.config = deps.config;
    this.contractId = deps.contractId;
    this.detector = deps.detector;
    this.alertSink = deps.alertSink;
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    console.log(
      JSON.stringify({
        level: 'info',
        event: 'poller_started',
        contractId: this.contractId,
        pollIntervalMs: this.config.POLL_INTERVAL_MS,
      }),
    );

    while (this.running) {
      await this.tick();
      await this.sleep(this.config.POLL_INTERVAL_MS);
    }
  }

  stop(): void {
    this.running = false;
  }

  private async tick(): Promise<void> {
    const state = this.db.getSystemState();
    const startLedger = state.last_ledger ?? undefined;
    const cursor = state.last_cursor ?? undefined;

    let opts: GetEventsOptions = {
      contractIds: [this.contractId],
      limit: 100,
    };
    if (startLedger !== undefined) opts.startLedger = startLedger;
    if (cursor !== undefined) opts.cursor = cursor;

    let result;
    try {
      result = await this.rpc.getEvents(opts);
    } catch (err) {
      const rpcErr = err as Error;
      const failureCount = this.db.incrementRpcFailureCount();
      this.db.setLastRpcError(rpcErr.message);
      console.log(
        JSON.stringify({
          level: 'error',
          event: 'rpc_failure',
          message: rpcErr.message,
          retryable: rpcErr instanceof RpcError ? rpcErr.retryable : true,
          cursorPreserved: state.last_cursor ?? null,
          rpcFailureCount: failureCount,
        }),
      );
      // Cursor does not advance on RPC failure; next tick retries same window.
      return;
    }

    // RPC call succeeded: clear last RPC error
    this.db.setLastRpcError(null);

    const events = result.events ?? [];
    if (events.length === 0) {
      return;
    }

    const now = new Date().toISOString();
    const dbEvents: ProcessedEvent[] = events.map((ev: SorobanEventLike, idx: number) => ({
      event_id: ev.paging_token ?? `${ev.ledger ?? 0}-${ev.tx_index ?? 0}-${idx}`,
      contract_id: this.contractId,
      ledger: ev.ledger ?? 0,
      tx_index: ev.tx_index ?? 0,
      event_index: ev.event_index ?? idx,
      payload: JSON.stringify(ev),
      processed_at: now,
    }));

    const { inserted, newCursor } = this.db.insertEventsAndAdvanceCursor(
      this.contractId,
      dbEvents,
      state.last_cursor,
    );

    // Run detection only for newly inserted events (idempotency guarantee)
    if (inserted > 0) {
      // Detection runs on all events in the page only when inserted > 0.
      // The detector itself checks anomaly_state for counter idempotency,
      // so re-evaluating already-counted events is safe.
      for (const ev of dbEvents) {
        const result = this.detector.detect(ev.payload, this.contractId);
        for (const alert of result.alerts) {
          this.alertSink.emit(alert);
        }
      }
    }

    // Update last_ledger if we have events
    const lastLedger = Math.max(...events.map((ev) => ev.ledger ?? 0));
    if (newCursor !== null) {
      this.db.setSystemState('last_ledger', String(lastLedger));
    }

    console.log(
      JSON.stringify({
        level: 'info',
        event: 'page_processed',
        contractId: this.contractId,
        eventsReturned: events.length,
        eventsInserted: inserted,
        cursor: newCursor ?? state.last_cursor,
        lastLedger,
      }),
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

interface SorobanEventLike {
  ledger?: number;
  tx_index?: number;
  event_index?: number;
  paging_token?: string;
  [key: string]: unknown;
}

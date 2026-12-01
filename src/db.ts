import { DatabaseSync } from 'node:sqlite';

export interface ProcessedEvent {
  event_id: string;
  contract_id: string;
  ledger: number;
  tx_index: number;
  event_index: number;
  payload: string;
  processed_at: string;
}

export interface SystemState {
  last_cursor: string | null;
  last_ledger: number | null;
  rpc_failure_count: number;
  last_rpc_error: string | null;
}

export interface AnomalyEntry {
  key: string;
  value: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS system_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS processed_events (
    event_id TEXT PRIMARY KEY,
    contract_id TEXT NOT NULL,
    ledger INTEGER NOT NULL,
    tx_index INTEGER NOT NULL,
    event_index INTEGER NOT NULL,
    payload TEXT NOT NULL,
    processed_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS anomaly_state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`;

export class DatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseError';
  }
}

export class WatchdogDB {
  private db: DatabaseSync;

  constructor(dbPath: string) {
    this.db = new DatabaseSync(dbPath, { readOnly: false });
    this.db.exec(SCHEMA);
  }

  private busyRetry<T>(fn: () => T, maxAttempts = 5): T {
    let lastErr: Error | null = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return fn();
      } catch (err) {
        lastErr = err as Error;
        const msg = (err as Error).message;
        if (!msg.includes('SQLITE_BUSY') && !msg.includes('database is locked')) {
          throw err;
        }
        if (attempt < maxAttempts) {
          const sleepMs = 50 * attempt;
          const start = Date.now();
          while (Date.now() - start < sleepMs) {
            // busy-wait short block
          }
        }
      }
    }
    throw new DatabaseError(`SQLite busy after ${maxAttempts} attempts: ${lastErr?.message}`);
  }

  getSystemState(): SystemState {
    return this.busyRetry(() => {
      const rows = this.db
        .prepare(
          `SELECT key, value FROM system_state WHERE key IN ('last_cursor', 'last_ledger', 'rpc_failure_count', 'last_rpc_error')`,
        )
        .all() as Array<{ key: string; value: string }>;
      const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
      return {
        last_cursor: map['last_cursor'] ?? null,
        last_ledger: map['last_ledger'] ? parseInt(map['last_ledger'], 10) : null,
        rpc_failure_count: map['rpc_failure_count'] ? parseInt(map['rpc_failure_count'], 10) : 0,
        last_rpc_error: map['last_rpc_error'] ?? null,
      };
    });
  }

  setSystemState(key: string, value: string): void {
    this.busyRetry(() => {
      this.db
        .prepare(`INSERT INTO system_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(key, value);
    });
  }

  incrementRpcFailureCount(): number {
    return this.busyRetry(() => {
      const row = this.db
        .prepare(`SELECT value FROM system_state WHERE key = 'rpc_failure_count'`)
        .get() as { value: string } | undefined;
      const current = row ? parseInt(row.value, 10) : 0;
      const next = current + 1;
      this.db
        .prepare(`INSERT INTO system_state (key, value) VALUES ('rpc_failure_count', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(String(next));
      return next;
    });
  }

  setLastRpcError(error: string | null): void {
    if (error === null) {
      this.db
        .prepare(`DELETE FROM system_state WHERE key = 'last_rpc_error'`)
        .run();
    } else {
      this.db
        .prepare(`INSERT INTO system_state (key, value) VALUES ('last_rpc_error', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(error);
    }
  }

  getAnomalyState(key: string): string | null {
    return this.busyRetry(() => {
      const row = this.db
        .prepare(`SELECT value FROM anomaly_state WHERE key = ?`)
        .get(key) as { value: string } | undefined;
      return row ? row.value : null;
    });
  }

  setAnomalyState(key: string, value: string): void {
    this.busyRetry(() => {
      this.db
        .prepare(`INSERT INTO anomaly_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(key, value);
    });
  }

  getEventsCount(): number {
    return this.busyRetry(() => {
      const row = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM processed_events`)
        .get() as { cnt: number };
      return row.cnt;
    });
  }

  /**
   * Inserts events and advances the cursor in a single transaction.
   * Returns the number of newly inserted events (deduped by event_id).
   * Cursor only advances for events that were actually inserted.
   */
  insertEventsAndAdvanceCursor(
    contractId: string,
    events: Array<{
      event_id: string;
      ledger: number;
      tx_index: number;
      event_index: number;
      payload: string;
      processed_at: string;
    }>,
    lastCursor: string | null,
  ): { inserted: number; newCursor: string | null } {
    return this.busyRetry(() => {
      let inserted = 0;
      let newCursor = lastCursor;

      const insertStmt = this.db.prepare(
        `INSERT INTO processed_events (event_id, contract_id, ledger, tx_index, event_index, payload, processed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(event_id) DO NOTHING`,
      );

      const updateCursorStmt = this.db.prepare(
        `INSERT INTO system_state (key, value) VALUES ('last_cursor', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      );

      this.db.exec('BEGIN TRANSACTION');
      try {
        for (const ev of events) {
          const info = insertStmt.run(
            ev.event_id,
            contractId,
            ev.ledger,
            ev.tx_index,
            ev.event_index,
            ev.payload,
            ev.processed_at,
          );
          if (info.changes > 0) {
            inserted += 1;
            newCursor = ev.event_id;
          }
        }

        if (newCursor !== null) {
          updateCursorStmt.run(newCursor);
        }

        this.db.exec('COMMIT');
        return { inserted, newCursor };
      } catch (err) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback errors
        }
        throw err;
      }
    });
  }

  addFailureTimestamp(contractId: string, timestamp: string): void {
    const key = `failure_timestamps:${contractId}`;
    const existing = this.getAnomalyState(key);
    const timestamps: string[] = existing ? JSON.parse(existing) : [];
    timestamps.push(timestamp);
    this.setAnomalyState(key, JSON.stringify(timestamps));
  }

  getFailureTimestamps(contractId: string): string[] {
    const key = `failure_timestamps:${contractId}`;
    const existing = this.getAnomalyState(key);
    return existing ? JSON.parse(existing) : [];
  }

  pruneFailureTimestamps(contractId: string, windowMs: number): string[] {
    const key = `failure_timestamps:${contractId}`;
    const existing = this.getAnomalyState(key);
    if (!existing) return [];
    const timestamps: string[] = JSON.parse(existing);
    const cutoff = Date.now() - windowMs;
    const pruned = timestamps.filter((ts) => new Date(ts).getTime() > cutoff);
    this.setAnomalyState(key, JSON.stringify(pruned));
    return pruned;
  }

  setExecutableInfo(contractId: string, oldExec: string | null, newExec: string): void {
    const key = `executable:${contractId}`;
    this.setAnomalyState(key, JSON.stringify({ oldExec, newExec, changedAt: new Date().toISOString() }));
  }

  getExecutableInfo(contractId: string): { oldExec: string | null; newExec: string; changedAt: string } | null {
    const key = `executable:${contractId}`;
    const existing = this.getAnomalyState(key);
    return existing ? (JSON.parse(existing) as { oldExec: string | null; newExec: string; changedAt: string }) : null;
  }

  close(): void {
    this.db.close();
  }
}

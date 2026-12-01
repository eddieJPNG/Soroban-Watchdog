export class RpcError extends Error {
  override name: string;
  readonly retryable: boolean;
  readonly statusCode?: number;
  override readonly cause?: Error;

  constructor(message: string, opts: { retryable?: boolean; statusCode?: number; cause?: Error } = {}) {
    super(message);
    this.name = 'RpcError';
    this.retryable = opts.retryable ?? true;
    this.statusCode = opts.statusCode;
    this.cause = opts.cause;
  }
}

export interface GetEventsOptions {
  contractIds: string[];
  startLedger?: number;
  cursor?: string;
  limit?: number;
}

export interface SorobanEvent {
  ledger?: number;
  tx_index?: number;
  event_index?: number;
  paging_token?: string;
  [key: string]: unknown;
}

export interface EventsResponse {
  events: SorobanEvent[];
}

export interface GetEventsResult {
  events: SorobanEvent[];
  nextCursor: string | null;
}

export class RpcClient {
  constructor(private readonly rpcUrl: string, private readonly maxAttempts = 5) {}

  async getEvents(opts: GetEventsOptions): Promise<GetEventsResult> {
    let lastErr: Error | undefined;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const result = await this.fetchGetEvents(opts);
        return result;
      } catch (err) {
        lastErr = err as Error;
        const rpcErr = err as RpcError;
        if (!(rpcErr instanceof RpcError) || !rpcErr.retryable) {
          throw err;
        }
        if (attempt < this.maxAttempts) {
          await this.sleep(this.backoffMs(attempt));
        }
      }
    }

    throw new RpcError(
      `getEvents falhou após ${this.maxAttempts} tentativas: ${lastErr?.message}`,
      { retryable: false, cause: lastErr },
    );
  }

  private async fetchGetEvents(opts: GetEventsOptions): Promise<GetEventsResult> {
    const params: Record<string, string> = {
      contractIds: opts.contractIds.join(','),
    };
    if (opts.startLedger !== undefined) {
      params['startLedger'] = String(opts.startLedger);
    }
    if (opts.cursor !== undefined) {
      params['cursor'] = opts.cursor;
    }
    if (opts.limit !== undefined) {
      params['limit'] = String(opts.limit);
    }

    const queryString = new URLSearchParams(params).toString();
    const url = `${this.rpcUrl}/events?${queryString}`;

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new RpcError(
        `RPC request falhou: ${err instanceof Error ? err.message : String(err)}`,
        { retryable: true, cause: err instanceof Error ? err : undefined },
      );
    }

    if (!response.ok) {
      const status = response.status;
      const retryable = status >= 500 || status === 429 || status === 408;
      let body = '';
      try {
        body = await response.text();
      } catch {
        // ignore body read errors
      }
      throw new RpcError(
        `RPC HTTP ${status}: ${body.slice(0, 200)}`,
        { retryable, statusCode: status },
      );
    }

    let data: EventsResponse;
    try {
      data = (await response.json()) as EventsResponse;
    } catch (err) {
      throw new RpcError(
        `Resposta RPC não é JSON válido: ${err instanceof Error ? err.message : String(err)}`,
        { retryable: true },
      );
    }

    const events = data.events ?? [];
    const lastEvent = events[events.length - 1];
    const nextCursor = lastEvent ? (lastEvent.paging_token ?? null) : null;

    return { events, nextCursor };
  }

  private backoffMs(attempt: number): number {
    const base = 1000;
    const max = 30000;
    const jitter = Math.floor(Math.random() * 1000);
    return Math.min(base * Math.pow(2, attempt - 1) + jitter, max);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

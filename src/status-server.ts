import { createServer } from 'node:http';
import { Alert } from './alerts.js';

const GREEN = '\x1b[32m';
const BLACK = '\x1b[30m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';

export interface StatusProvider {
  getStatus(): Promise<Status>;
  getAlerts(): Alert[];
}

export interface Status {
  contractId: string;
  lastCursor: string | null;
  lastLedger: number | null;
  eventsProcessed: number;
  rpcFailureCount: number;
  lastRpcError: string | null;
  anomalies: string[];
}

export class StatusServer {
  private server: ReturnType<typeof createServer>;
  private port: number;
  private provider: StatusProvider;
  private running = false;

  constructor(port: number, provider: StatusProvider) {
    this.port = port;
    this.provider = provider;
    this.server = createServer((req, res) => {
      this.handleRequest(req, res);
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.listen(this.port, () => {
        this.running = true;
        console.log(
          JSON.stringify({
            level: 'info',
            event: 'status_server_started',
            port: this.port,
          }),
        );
        resolve();
      });
      this.server.on('error', reject);
    });
  }

  stop(): void {
    if (this.running) {
      this.server.close();
      this.running = false;
    }
  }

  private async handleRequest(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '', `http://localhost:${this.port}`);
    const pathname = url.pathname;

    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (pathname === '/status' && req.method === 'GET') {
      try {
        const status = await this.provider.getStatus();
        res.writeHead(200);
        res.end(this.renderStatus(status));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    } else if (pathname === '/alerts' && req.method === 'GET') {
      try {
        const alerts = this.provider.getAlerts();
        res.writeHead(200);
        res.end(JSON.stringify(alerts, null, 2));
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    } else {
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'not found' }));
    }
  }

  private renderStatus(status: Status): string {
    const cursor = status.lastCursor ?? '-';
    const ledger = String(status.lastLedger ?? '-');
    const anomalies = status.anomalies.length > 0 ? status.anomalies.join(', ') : 'nenhuma';
    const rpcError = status.lastRpcError ?? '-';
    const rpcFailColor = status.rpcFailureCount > 0 ? `${RED}${BOLD}` : `${GREEN}`;

    return JSON.stringify(
      {
        contractId: status.contractId,
        lastCursor: cursor,
        lastLedger: ledger,
        eventsProcessed: status.eventsProcessed,
        rpcFailureCount: status.rpcFailureCount,
        lastRpcError: rpcError,
        anomalies: status.anomalies,
        _ansi: {
          contractId: `${BLACK}${BOLD}${status.contractId}${RESET}`,
          cursor: `${GREEN}${cursor}${RESET}`,
          ledger: `${GREEN}${ledger}${RESET}`,
          eventsProcessed: `${GREEN}${status.eventsProcessed}${RESET}`,
          rpcFailureCount: `${rpcFailColor}${status.rpcFailureCount}${RESET}`,
          lastRpcError: rpcError === '-' ? `${GREEN}-${RESET}` : `${RED}${BOLD}${rpcError}${RESET}`,
          anomalies: anomalies === 'nenhuma' ? `${GREEN}${anomalies}${RESET}` : `${RED}${BOLD}${anomalies}${RESET}`,
        },
      },
      null,
      2,
    );
  }
}

const RED = '\x1b[31m';

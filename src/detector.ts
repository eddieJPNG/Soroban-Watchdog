import { WatchdogDB } from './db.js';

export interface Alert {
  id: string;
  timestamp: string;
  type: 'recurring_failure' | 'executable_update';
  severity: 'info' | 'warning' | 'critical';
  message: string;
  contractId: string;
  details: Record<string, unknown>;
}

export interface DetectorConfig {
  failureWindowMin: number;
  failureThreshold: number;
  failureTopicPatterns: string[];
}

export interface DetectionResult {
  alerts: Alert[];
}

const DEFAULT_CONFIG: DetectorConfig = {
  failureWindowMin: 5,
  failureThreshold: 5,
  failureTopicPatterns: ['error', 'failed'],
};

export class AnomalyDetector {
  private db: WatchdogDB;
  private config: DetectorConfig;

  constructor(db: WatchdogDB, config: Partial<DetectorConfig> = {}) {
    this.db = db;
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  detect(eventPayload: string, contractId: string): DetectionResult {
    const alerts: Alert[] = [];

    const failureAlert = this.checkRecurringFailure(eventPayload, contractId);
    if (failureAlert) alerts.push(failureAlert);

    const upgradeAlert = this.checkExecutableUpdate(eventPayload, contractId);
    if (upgradeAlert) alerts.push(upgradeAlert);

    return { alerts };
  }

  private checkRecurringFailure(eventPayload: string, contractId: string): Alert | null {
    const isFailure = this.config.failureTopicPatterns.some((pattern) =>
      eventPayload.toLowerCase().includes(pattern.toLowerCase()),
    );

    if (!isFailure) return null;

    const now = new Date().toISOString();
    this.db.addFailureTimestamp(contractId, now);

    const windowMs = this.config.failureWindowMin * 60 * 1000;
    const recent = this.db.pruneFailureTimestamps(contractId, windowMs);

    if (recent.length >= this.config.failureThreshold) {
      return {
        id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: now,
        type: 'recurring_failure',
        severity: 'critical',
        message: `Falhas recorrentes detectadas: ${recent.length} eventos de falha em ${this.config.failureWindowMin} min`,
        contractId,
        details: {
          failureCount: recent.length,
          windowMin: this.config.failureWindowMin,
          threshold: this.config.failureThreshold,
          firstFailure: recent[0] ?? null,
          lastFailure: recent[recent.length - 1] ?? null,
        },
      };
    }

    return null;
  }

  private checkExecutableUpdate(eventPayload: string, contractId: string): Alert | null {
    const lower = eventPayload.toLowerCase();
    if (!lower.includes('executable_update')) return null;

    let oldExec: string | null = null;
    let newExec: string | null = null;

    try {
      const parsed = JSON.parse(eventPayload);
      oldExec = parsed.old_executable ?? parsed.oldExec ?? parsed.previous_executable ?? null;
      newExec = parsed.new_executable ?? parsed.newExec ?? parsed.executable ?? null;
    } catch {
      // tolerate malformed payload
    }

    const prev = this.db.getExecutableInfo(contractId);
    const now = new Date().toISOString();

    this.db.setExecutableInfo(contractId, prev ? prev.newExec : null, newExec ?? 'unknown');

    return {
      id: `alert-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: now,
      type: 'executable_update',
      severity: 'info',
      message: `Upgrade detectado: executável alterado de ${oldExec ?? 'desconhecido'} para ${newExec ?? 'desconhecido'}`,
      contractId,
      details: {
        oldExec: oldExec ?? prev?.newExec ?? null,
        newExec: newExec ?? 'unknown',
        changedAt: now,
      },
    };
  }
}

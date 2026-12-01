export interface Alert {
  id: string;
  timestamp: string;
  type: 'recurring_failure' | 'executable_update';
  severity: 'info' | 'warning' | 'critical';
  message: string;
  contractId: string;
  details: Record<string, unknown>;
}

export class AlertSink {
  private buffer: Alert[] = [];
  private readonly maxSize: number;

  constructor(maxSize = 100) {
    this.maxSize = maxSize;
  }

  emit(alert: Alert): void {
    console.log(
      JSON.stringify({
        level: 'alert',
        event: 'anomaly_detected',
        alertId: alert.id,
        type: alert.type,
        severity: alert.severity,
        message: alert.message,
        contractId: alert.contractId,
        timestamp: alert.timestamp,
        details: alert.details,
      }),
    );

    this.buffer.unshift(alert);
    if (this.buffer.length > this.maxSize) {
      this.buffer.pop();
    }
  }

  getAll(): Alert[] {
    return [...this.buffer];
  }
}

/**
 * Pluggable AlertSink implementations.
 * Guarantees no silent failures: every exhausted step failure emits a structured AlertEvent.
 */

import type { AlertEvent } from '../format/types.ts';

export interface AlertSink {
  send(event: AlertEvent): Promise<void>;
}

export class InMemoryAlertSink implements AlertSink {
  readonly events: AlertEvent[] = [];

  async send(event: AlertEvent): Promise<void> {
    this.events.push(structuredClone(event));
  }
}

export class ConsoleAlertSink implements AlertSink {
  async send(event: AlertEvent): Promise<void> {
    console.error(
      `[workflow-alert] ${event.severity.toUpperCase()} workflow=${event.workflowId} run=${event.runId} step=${event.stepId} attempts=${event.attemptCount}: ${event.error}`,
    );
  }
}

export class WebhookAlertSink implements AlertSink {
  private readonly url: string;
  private readonly headers: Record<string, string>;

  constructor(url: string, headers: Record<string, string> = {}) {
    this.url = url;
    this.headers = headers;
  }

  async send(event: AlertEvent): Promise<void> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...this.headers,
      },
      body: JSON.stringify(event),
    });
    if (!response.ok) {
      throw new Error(`WebhookAlertSink failed with HTTP ${response.status}`);
    }
  }
}

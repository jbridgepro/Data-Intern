/**
 * Connector interface and registry for the deterministic workflow engine.
 */

import type { ConnectorType } from '../format/types.ts';

export interface ConnectorExecutionContext {
  workflowId: string;
  runId: string;
  stepId: string;
  attempt: number;
  signal: AbortSignal;
}

export interface Connector {
  readonly type: ConnectorType;
  execute(
    action: string,
    params: Record<string, unknown>,
    context: ConnectorExecutionContext,
  ): Promise<unknown>;
}

export class ConnectorError extends Error {
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly cause?: unknown;

  constructor(message: string, options?: { retryable?: boolean; statusCode?: number; cause?: unknown }) {
    super(message);
    this.name = 'ConnectorError';
    this.retryable = options?.retryable ?? true;
    this.statusCode = options?.statusCode;
    this.cause = options?.cause;
  }
}

export class ConnectorRegistry {
  private readonly connectors = new Map<ConnectorType, Connector>();

  register(connector: Connector): this {
    this.connectors.set(connector.type, connector);
    return this;
  }

  get(type: ConnectorType): Connector {
    const connector = this.connectors.get(type);
    if (!connector) {
      throw new ConnectorError(`No connector registered for type "${type}".`, { retryable: false });
    }
    return connector;
  }

  has(type: ConnectorType): boolean {
    return this.connectors.has(type);
  }
}

/**
 * Dynamic OpenAPI 3.x connector.
 * Imports one or more OpenAPI 3.x specs and executes operations by operationId
 * without hand-building vendor-specific connector code.
 */

import { readFile } from 'node:fs/promises';
import { HttpConnector, type HttpResponseOutput } from './http.ts';
import { ConnectorError, type Connector, type ConnectorExecutionContext } from './types.ts';

export interface OpenAPIParameter {
  name: string;
  in: 'path' | 'query' | 'header' | 'cookie';
  required?: boolean;
}

export interface OpenAPIOperation {
  operationId?: string;
  summary?: string;
  parameters?: OpenAPIParameter[];
  requestBody?: { required?: boolean };
}

export interface OpenAPISpec {
  openapi: string;
  info: { title: string; version: string };
  servers?: Array<{ url: string }>;
  paths: Record<string, Record<string, OpenAPIOperation>>;
}

interface IndexedOperation {
  specId: string;
  baseUrl: string;
  method: string;
  pathTemplate: string;
  operationId: string;
  parameters: OpenAPIParameter[];
  bodyRequired: boolean;
}

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head']);

export class OpenAPIConnector implements Connector {
  readonly type = 'openapi' as const;
  private readonly http: HttpConnector;
  private readonly operations = new Map<string, IndexedOperation>();

  constructor(http: HttpConnector = new HttpConnector()) {
    this.http = http;
  }

  /**
   * Registers an OpenAPI 3.x spec object under `specId`.
   * Operations become callable as `<specId>.<operationId>` (and `<operationId>` if unambiguous).
   */
  registerSpec(specId: string, spec: OpenAPISpec, baseUrlOverride?: string): string[] {
    if (!spec.openapi?.startsWith('3.')) {
      throw new Error(`OpenAPI spec "${specId}" must be OpenAPI 3.x (found "${spec.openapi}").`);
    }
    const baseUrl = (baseUrlOverride ?? spec.servers?.[0]?.url ?? '').replace(/\/$/, '');
    if (!baseUrl) {
      throw new Error(`OpenAPI spec "${specId}" has no server URL and no baseUrlOverride was provided.`);
    }

    const registered: string[] = [];
    for (const [pathTemplate, pathItem] of Object.entries(spec.paths ?? {})) {
      const pathLevelParams = Array.isArray((pathItem as unknown as { parameters?: OpenAPIParameter[] }).parameters)
        ? (pathItem as unknown as { parameters: OpenAPIParameter[] }).parameters
        : [];

      for (const [method, operation] of Object.entries(pathItem ?? {})) {
        if (!HTTP_METHODS.has(method.toLowerCase())) continue;
        if (!operation?.operationId) continue;

        const indexed: IndexedOperation = {
          specId,
          baseUrl,
          method: method.toUpperCase(),
          pathTemplate,
          operationId: operation.operationId,
          parameters: [...pathLevelParams, ...(operation.parameters ?? [])],
          bodyRequired: Boolean(operation.requestBody?.required),
        };

        const qualified = `${specId}.${operation.operationId}`;
        this.operations.set(qualified, indexed);
        if (!this.operations.has(operation.operationId)) {
          this.operations.set(operation.operationId, indexed);
        }
        registered.push(qualified);
      }
    }
    return registered;
  }

  async registerSpecFile(specId: string, filePath: string, baseUrlOverride?: string): Promise<string[]> {
    const raw = await readFile(filePath, 'utf8');
    const spec = JSON.parse(raw) as OpenAPISpec;
    return this.registerSpec(specId, spec, baseUrlOverride);
  }

  listOperations(): string[] {
    return [...new Set([...this.operations.values()].map(o => `${o.specId}.${o.operationId}`))].sort();
  }

  async execute(
    action: string,
    params: Record<string, unknown>,
    context: ConnectorExecutionContext,
  ): Promise<HttpResponseOutput> {
    const op = this.operations.get(action);
    if (!op) {
      throw new ConnectorError(`Unknown OpenAPI operation "${action}".`, { retryable: false });
    }

    let resolvedPath = op.pathTemplate;
    const query: Record<string, unknown> = {};
    const headers: Record<string, unknown> =
      params.headers && typeof params.headers === 'object' && !Array.isArray(params.headers)
        ? { ...(params.headers as Record<string, unknown>) }
        : {};

    for (const p of op.parameters) {
      const value = params[p.name];
      if (value === undefined || value === null) {
        if (p.required) {
          throw new ConnectorError(
            `OpenAPI operation "${action}" missing required ${p.in} parameter "${p.name}".`,
            { retryable: false },
          );
        }
        continue;
      }

      if (p.in === 'path') {
        resolvedPath = resolvedPath.replace(`{${p.name}}`, encodeURIComponent(String(value)));
      } else if (p.in === 'query') {
        query[p.name] = value;
      } else if (p.in === 'header') {
        headers[p.name] = String(value);
      }
    }

    if (op.bodyRequired && params.body === undefined) {
      throw new ConnectorError(`OpenAPI operation "${action}" requires a request "body".`, {
        retryable: false,
      });
    }

    const url = `${op.baseUrl}${resolvedPath.startsWith('/') ? '' : '/'}${resolvedPath}`;
    return this.http.execute(
      op.method.toLowerCase(),
      {
        url,
        query,
        headers,
        ...(params.body !== undefined ? { body: params.body } : {}),
        ...(params.expectedStatus !== undefined ? { expectedStatus: params.expectedStatus } : {}),
      },
      context,
    );
  }
}

/**
 * Generic HTTP connector built on Node 22's native fetch.
 * Supports GET/POST/PUT/PATCH/DELETE, query params, headers, JSON/text bodies,
 * expectedStatus validation, and AbortSignal timeout cancellation.
 */

import { ConnectorError, type Connector, type ConnectorExecutionContext } from './types.ts';

export interface HttpResponseOutput {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  body: unknown;
}

const METHOD_ACTIONS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head']);

export class HttpConnector implements Connector {
  readonly type = 'http' as const;

  async execute(
    action: string,
    params: Record<string, unknown>,
    context: ConnectorExecutionContext,
  ): Promise<HttpResponseOutput> {
    const lowerAction = action.toLowerCase();
    const method = METHOD_ACTIONS.has(lowerAction)
      ? lowerAction.toUpperCase()
      : String(params.method ?? 'GET').toUpperCase();

    const rawUrl = params.url;
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      throw new ConnectorError('HTTP connector requires a non-empty "url" param.', { retryable: false });
    }

    const url = new URL(rawUrl);
    if (params.query && typeof params.query === 'object' && !Array.isArray(params.query)) {
      for (const [k, v] of Object.entries(params.query as Record<string, unknown>)) {
        if (v !== undefined && v !== null) {
          url.searchParams.set(k, String(v));
        }
      }
    }

    const headers: Record<string, string> = {};
    if (params.headers && typeof params.headers === 'object' && !Array.isArray(params.headers)) {
      for (const [k, v] of Object.entries(params.headers as Record<string, unknown>)) {
        if (v !== undefined && v !== null) {
          headers[k] = String(v);
        }
      }
    }

    let body: string | undefined;
    if (params.body !== undefined && method !== 'GET' && method !== 'HEAD') {
      if (typeof params.body === 'string') {
        body = params.body;
      } else {
        body = JSON.stringify(params.body);
        if (!Object.keys(headers).some(h => h.toLowerCase() === 'content-type')) {
          headers['content-type'] = 'application/json';
        }
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body,
        signal: context.signal,
      });
    } catch (err) {
      throw new ConnectorError(
        `HTTP ${method} ${url.origin}${url.pathname} failed: ${err instanceof Error ? err.message : String(err)}`,
        { retryable: true, cause: err },
      );
    }

    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    const contentType = response.headers.get('content-type') ?? '';
    const text = await response.text();
    let parsedBody: unknown = text;
    if (contentType.includes('application/json') && text.length > 0) {
      try {
        parsedBody = JSON.parse(text);
      } catch {
        parsedBody = text;
      }
    }

    const expectedStatus = params.expectedStatus;
    const isExpected =
      typeof expectedStatus === 'number'
        ? response.status === expectedStatus
        : Array.isArray(expectedStatus)
          ? expectedStatus.includes(response.status)
          : response.ok;

    if (!isExpected) {
      const retryable = response.status >= 500 || response.status === 429 || response.status === 408;
      throw new ConnectorError(
        `HTTP ${method} ${url.pathname} returned unexpected status ${response.status}`,
        { retryable, statusCode: response.status },
      );
    }

    return {
      status: response.status,
      ok: response.ok,
      headers: responseHeaders,
      body: parsedBody,
    };
  }
}

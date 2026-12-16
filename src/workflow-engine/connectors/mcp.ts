/**
 * Model Context Protocol (MCP) JSON-RPC 2.0 connector.
 * Supports:
 * - stdio transport (spawns local MCP server command, performs initialize -> notifications/initialized -> tools/call)
 * - http transport (JSON-RPC 2.0 over HTTP POST for remote/cloud MCP servers)
 */

import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { ConnectorError, type Connector, type ConnectorExecutionContext } from './types.ts';

export interface StdioMcpServerConfig {
  transport: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface HttpMcpServerConfig {
  transport: 'http';
  url: string;
  headers?: Record<string, string>;
}

export type McpServerConfig = StdioMcpServerConfig | HttpMcpServerConfig;

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface McpToolCallResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  structuredContent?: unknown;
  isError?: boolean;
}

export class McpConnector implements Connector {
  readonly type = 'mcp' as const;
  private readonly servers = new Map<string, McpServerConfig>();

  registerServer(serverId: string, config: McpServerConfig): this {
    this.servers.set(serverId, config);
    return this;
  }

  private resolveTarget(action: string): { serverId: string; toolName: string; config: McpServerConfig } {
    const dotIdx = action.indexOf('.');
    if (dotIdx > 0) {
      const serverId = action.slice(0, dotIdx);
      const toolName = action.slice(dotIdx + 1);
      const config = this.servers.get(serverId);
      if (!config) {
        throw new ConnectorError(`Unknown MCP server "${serverId}".`, { retryable: false });
      }
      return { serverId, toolName, config };
    }

    if (this.servers.size === 1) {
      const [serverId, config] = [...this.servers.entries()][0];
      return { serverId, toolName: action, config };
    }

    throw new ConnectorError(
      `MCP action "${action}" must be formatted as "<serverId>.<toolName>".`,
      { retryable: false },
    );
  }

  async execute(
    action: string,
    params: Record<string, unknown>,
    context: ConnectorExecutionContext,
  ): Promise<McpToolCallResult> {
    const { toolName, config } = this.resolveTarget(action);
    const result =
      config.transport === 'stdio'
        ? await this.callStdio(config, toolName, params, context.signal)
        : await this.callHttp(config, toolName, params, context.signal);

    if (result.isError) {
      const firstText = result.content?.find(c => typeof c.text === 'string')?.text ?? 'MCP tool returned isError=true';
      throw new ConnectorError(`MCP tool "${action}" error: ${firstText}`, { retryable: true });
    }
    return result;
  }

  private async callStdio(
    config: StdioMcpServerConfig,
    toolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpToolCallResult> {
    return new Promise<McpToolCallResult>((resolve, reject) => {
      const child = spawn(config.command, config.args ?? [], {
        cwd: config.cwd,
        env: { ...process.env, ...(config.env ?? {}) },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      const rl = readline.createInterface({ input: child.stdout });
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
      let nextId = 1;
      let settled = false;
      let stderrBuf = '';

      const cleanup = () => {
        rl.close();
        signal.removeEventListener('abort', onAbort);
        if (!child.killed) {
          child.kill('SIGTERM');
        }
      };

      const failAll = (err: Error) => {
        if (settled) return;
        settled = true;
        for (const p of pending.values()) p.reject(err);
        pending.clear();
        cleanup();
        reject(err);
      };

      const onAbort = () => {
        failAll(new ConnectorError(`MCP stdio call "${toolName}" aborted`, { retryable: true }));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });

      child.stderr.on('data', chunk => {
        stderrBuf += String(chunk);
      });

      child.on('error', err => {
        failAll(new ConnectorError(`Failed to spawn MCP server "${config.command}": ${err.message}`, { retryable: true, cause: err }));
      });

      child.on('exit', code => {
        if (!settled) {
          failAll(new ConnectorError(`MCP server exited unexpectedly (code=${code}): ${stderrBuf.trim()}`, { retryable: true }));
        }
      });

      rl.on('line', line => {
        const trimmed = line.trim();
        if (!trimmed) return;
        let msg: JsonRpcResponse;
        try {
          msg = JSON.parse(trimmed) as JsonRpcResponse;
        } catch {
          return; // ignore non-JSON diagnostic lines
        }
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const waiter = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) {
            waiter.reject(new ConnectorError(`MCP JSON-RPC error (${msg.error.code}): ${msg.error.message}`, { retryable: true }));
          } else {
            waiter.resolve(msg.result);
          }
        }
      });

      const sendRequest = (method: string, params?: Record<string, unknown>): Promise<unknown> => {
        const id = nextId++;
        return new Promise((res, rej) => {
          pending.set(id, { resolve: res, reject: rej });
          const payload = JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
          child.stdin.write(`${payload}\n`);
        });
      };

      const sendNotification = (method: string, params?: Record<string, unknown>): void => {
        const payload = JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) });
        child.stdin.write(`${payload}\n`);
      };

      void (async () => {
        try {
          await sendRequest('initialize', {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'workflow-engine', version: '0.1.0' },
          });
          sendNotification('notifications/initialized');
          const result = (await sendRequest('tools/call', {
            name: toolName,
            arguments: args,
          })) as McpToolCallResult;

          if (!settled) {
            settled = true;
            cleanup();
            resolve(result);
          }
        } catch (err) {
          failAll(err instanceof Error ? err : new ConnectorError(String(err)));
        }
      })();
    });
  }

  private async callHttp(
    config: HttpMcpServerConfig,
    toolName: string,
    args: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpToolCallResult> {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.headers ?? {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
      signal,
    });

    if (!response.ok) {
      throw new ConnectorError(`MCP HTTP server returned status ${response.status}`, {
        retryable: response.status >= 500 || response.status === 429,
        statusCode: response.status,
      });
    }

    const msg = (await response.json()) as JsonRpcResponse;
    if (msg.error) {
      throw new ConnectorError(`MCP JSON-RPC error (${msg.error.code}): ${msg.error.message}`, {
        retryable: true,
      });
    }
    return msg.result as McpToolCallResult;
  }
}

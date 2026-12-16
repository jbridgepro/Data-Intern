import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { defineWorkflow } from '../authoring/code.ts';
import { HttpConnector } from '../connectors/http.ts';
import { McpConnector } from '../connectors/mcp.ts';
import { OpenAPIConnector, type OpenAPISpec } from '../connectors/openapi.ts';
import { ConnectorRegistry } from '../connectors/types.ts';
import { InMemoryAlertSink } from '../control/alerts.ts';
import { InMemoryRunHistoryStore } from '../control/history.ts';
import { WorkflowRunner } from '../engine/runner.ts';
import { MapSecretProvider } from '../engine/templates.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_MCP_SERVER = path.join(__dirname, 'fixtures', 'mock-mcp-server.mjs');

describe('Connectors (HTTP, OpenAPI 3.x, MCP) in end-to-end deterministic workflow', () => {
  let server: http.Server;
  let baseUrl: string;
  const receivedPosts: Array<{ url: string; auth?: string; body: unknown }> = [];

  before(async () => {
    server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');

      if (req.method === 'GET' && url.pathname === '/api/v1/workspaces/ws-42/metrics') {
        const date = url.searchParams.get('date');
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ workspace: 'ws-42', date, revenue: 2500, orders: 50 }));
        return;
      }

      if (req.method === 'POST' && url.pathname === '/webhooks/report') {
        let raw = '';
        req.on('data', chunk => {
          raw += chunk;
        });
        req.on('end', () => {
          const body = raw ? JSON.parse(raw) : null;
          receivedPosts.push({ url: url.pathname, auth: req.headers.authorization, body });
          res.writeHead(201, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ accepted: true, body }));
        });
        return;
      }

      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>(resolve => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  it('executes OpenAPI -> MCP (stdio) -> HTTP in a single deterministic workflow with 0 AI calls', async () => {
    const analyticsSpec: OpenAPISpec = {
      openapi: '3.0.3',
      info: { title: 'Analytics API', version: '1.0.0' },
      servers: [{ url: baseUrl }],
      paths: {
        '/api/v1/workspaces/{workspaceId}/metrics': {
          get: {
            operationId: 'getWorkspaceMetrics',
            parameters: [
              { name: 'workspaceId', in: 'path', required: true },
              { name: 'date', in: 'query', required: true },
            ],
          },
        },
      },
    };

    const httpConnector = new HttpConnector();
    const openApiConnector = new OpenAPIConnector(httpConnector);
    openApiConnector.registerSpec('analytics', analyticsSpec);

    const mcpConnector = new McpConnector().registerServer('math', {
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP_SERVER],
    });

    const connectors = new ConnectorRegistry()
      .register(httpConnector)
      .register(openApiConnector)
      .register(mcpConnector);

    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors,
      historyStore,
      alertSink,
      secretProvider: new MapSecretProvider({ WEBHOOK_TOKEN: 'tok_live_abc123' }),
    });

    const savedWorkflowText = defineWorkflow('analytics-aov-pipeline', 'Daily AOV Pipeline')
      .description('Fetch metrics via OpenAPI, compute AOV via MCP, post via HTTP')
      .input({ name: 'workspaceId', type: 'string', required: true })
      .input({ name: 'date', type: 'string', required: true })
      .step({
        id: 'fetch_metrics',
        name: 'Fetch workspace metrics (OpenAPI)',
        connector: 'openapi',
        action: 'analytics.getWorkspaceMetrics',
        params: {
          workspaceId: '{{inputs.workspaceId}}',
          date: '{{inputs.date}}',
        },
      })
      .step({
        id: 'calc_aov',
        name: 'Compute Average Order Value (MCP)',
        connector: 'mcp',
        action: 'math.compute_ratio',
        params: {
          numerator: '{{steps.fetch_metrics.output.body.revenue}}',
          denominator: '{{steps.fetch_metrics.output.body.orders}}',
          label: 'average_order_value',
        },
      })
      .step({
        id: 'publish_report',
        name: 'Publish AOV report (HTTP)',
        connector: 'http',
        action: 'post',
        params: {
          url: `${baseUrl}/webhooks/report`,
          headers: { Authorization: 'Bearer {{secrets.WEBHOOK_TOKEN}}' },
          body: {
            date: '{{inputs.date}}',
            aov: '{{steps.calc_aov.output.structuredContent.ratio}}',
          },
        },
      })
      .serialize();

    const run = await runner.runFromText(savedWorkflowText, {
      workspaceId: 'ws-42',
      date: '2026-12-16',
    });

    assert.equal(run.status, 'succeeded', run.error);
    assert.equal(run.aiCalls, 0);
    assert.equal(run.aiCostUsd, 0);
    assert.equal(run.steps.length, 3);
    assert.equal(alertSink.events.length, 0);

    assert.equal(receivedPosts.length, 1);
    assert.equal(receivedPosts[0].auth, 'Bearer tok_live_abc123');
    assert.deepEqual(receivedPosts[0].body, { date: '2026-12-16', aov: 50 });

    // Confirm secret was never persisted in run history
    const savedRun = await historyStore.get(run.runId);
    assert.ok(savedRun);
    assert.ok(!JSON.stringify(savedRun).includes('tok_live_abc123'));
  });

  it('surfaces MCP tool errors, retries, raises an alert, and writes run history', async () => {
    const mcpConnector = new McpConnector().registerServer('math', {
      transport: 'stdio',
      command: process.execPath,
      args: [MOCK_MCP_SERVER],
    });

    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(mcpConnector),
      historyStore,
      alertSink,
      sleep: async () => {},
    });

    const wf = defineWorkflow('mcp-div-zero', 'MCP Error Test')
      .step({
        id: 'bad_math',
        name: 'Divide by zero via MCP',
        connector: 'mcp',
        action: 'math.compute_ratio',
        params: { numerator: 100, denominator: 0 },
        retry: { maxAttempts: 2, backoffMs: 5, backoffMultiplier: 1 },
      })
      .build();

    const run = await runner.run(wf);

    assert.equal(run.status, 'failed');
    assert.equal(run.steps[0].attempts.length, 2);
    assert.equal(alertSink.events.length, 1);
    assert.match(alertSink.events[0].error, /Division by zero/);
    assert.ok(await historyStore.get(run.runId));
  });
});

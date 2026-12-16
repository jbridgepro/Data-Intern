import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serializeCanvasWorkflow, type CanvasGraph } from '../authoring/canvas.ts';
import { defineWorkflow } from '../authoring/code.ts';
import { parseWorkflow, serializeWorkflow } from '../format/canonical.ts';
import { validateWorkflow } from '../format/schema.ts';

describe('Saved workflow format & dual authoring (Code vs Canvas)', () => {
  it('produces byte-for-byte identical saved files from Code SDK and Canvas graph', () => {
    const fromCode = defineWorkflow('daily-metrics-sync', 'Daily Metrics Sync')
      .description('Fetch analytics KPIs via OpenAPI and post summary via HTTP')
      .trigger({ type: 'schedule', config: { cron: '0 8 * * *' } })
      .input({ name: 'reportDate', type: 'string', required: true, description: 'YYYY-MM-DD' })
      .input({ name: 'workspaceId', type: 'string', required: true })
      .step({
        id: 'fetch_metrics',
        name: 'Fetch daily KPIs',
        connector: 'openapi',
        action: 'analytics.getDailyMetrics',
        params: {
          date: '{{inputs.reportDate}}',
          workspaceId: '{{inputs.workspaceId}}',
          headers: { Authorization: 'Bearer {{secrets.ANALYTICS_API_TOKEN}}' },
        },
        retry: { maxAttempts: 3, backoffMs: 500 },
        timeoutMs: 8000,
      })
      .step({
        id: 'notify_slack',
        name: 'Send Slack summary',
        connector: 'http',
        action: 'post',
        params: {
          url: 'https://hooks.example.test/analytics',
          body: {
            date: '{{inputs.reportDate}}',
            revenue: '{{steps.fetch_metrics.output.body.revenue}}',
          },
        },
      })
      .settings({
        defaultTimeoutMs: 12000,
        alerts: { onFailure: true, channels: ['ops-slack', 'pagerduty'] },
      })
      .serialize();

    // Same workflow authored on a visual canvas with arbitrary x/y coordinates,
    // reversed input order, and reversed object key order in params.
    const canvasGraph: CanvasGraph = {
      workflowId: 'daily-metrics-sync',
      workflowName: 'Daily Metrics Sync',
      description: 'Fetch analytics KPIs via OpenAPI and post summary via HTTP',
      viewport: { x: 120, y: -45, zoom: 1.25 },
      inputs: [
        { name: 'workspaceId', type: 'string', required: true },
        { name: 'reportDate', type: 'string', required: true, description: 'YYYY-MM-DD' },
      ],
      settings: {
        defaultTimeoutMs: 12000,
        alerts: { onFailure: true, channels: ['pagerduty', 'ops-slack'] },
      },
      nodes: [
        {
          id: 'trigger_1',
          kind: 'trigger',
          position: { x: 0, y: 100 },
          data: { type: 'schedule', config: { cron: '0 8 * * *' } },
        },
        {
          id: 'notify_slack',
          kind: 'step',
          position: { x: 640, y: 120 },
          data: {
            label: 'Send Slack summary',
            connector: 'http',
            action: 'post',
            params: {
              body: {
                revenue: '{{steps.fetch_metrics.output.body.revenue}}',
                date: '{{inputs.reportDate}}',
              },
              url: 'https://hooks.example.test/analytics',
            },
          },
        },
        {
          id: 'fetch_metrics',
          kind: 'step',
          position: { x: 320, y: 110 },
          data: {
            label: 'Fetch daily KPIs',
            connector: 'openapi',
            action: 'analytics.getDailyMetrics',
            params: {
              headers: { Authorization: 'Bearer {{secrets.ANALYTICS_API_TOKEN}}' },
              workspaceId: '{{inputs.workspaceId}}',
              date: '{{inputs.reportDate}}',
            },
            timeoutMs: 8000,
            retry: { backoffMs: 500, maxAttempts: 3 },
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'trigger_1', target: 'fetch_metrics' },
        { id: 'e2', source: 'fetch_metrics', target: 'notify_slack' },
      ],
    };

    const fromCanvas = serializeCanvasWorkflow(canvasGraph);

    assert.equal(fromCanvas, fromCode, 'Canvas and Code must produce byte-identical saved workflow files');

    // Round-trip parse -> serialize must also remain byte-identical
    const parsed = parseWorkflow(fromCanvas);
    assert.equal(serializeWorkflow(parsed), fromCode);
  });

  it('rejects hardcoded secrets in workflow files', () => {
    const bad = defineWorkflow('leak-test', 'Leak Test')
      .step({
        id: 'call_api',
        name: 'Call API',
        connector: 'http',
        action: 'get',
        params: {
          url: 'https://api.example.test/data',
          headers: { Authorization: 'Bearer super-secret-literal-token-12345' },
        },
      })
      .build();

    const issues = validateWorkflow(bad);
    assert.ok(issues.some(i => /secret/i.test(i.message)), 'must flag literal Bearer token');
    assert.throws(() => serializeWorkflow(bad), /secret/i);
  });

  it('rejects references to steps that have not run yet or undeclared inputs', () => {
    const bad = defineWorkflow('ref-test', 'Ref Test')
      .step({
        id: 'first',
        name: 'First',
        connector: 'http',
        action: 'get',
        params: { url: 'https://example.test/{{steps.second.output.id}}?x={{inputs.missing}}' },
      })
      .step({
        id: 'second',
        name: 'Second',
        connector: 'http',
        action: 'get',
        params: { url: 'https://example.test/ok' },
      })
      .build();

    const issues = validateWorkflow(bad);
    assert.ok(issues.some(i => i.message.includes('steps.second.output.id')));
    assert.ok(issues.some(i => i.message.includes('inputs.missing')));
  });
});

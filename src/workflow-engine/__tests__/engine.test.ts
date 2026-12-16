import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { defineWorkflow } from '../authoring/code.ts';
import { ConnectorError, ConnectorRegistry, type Connector } from '../connectors/types.ts';
import { InMemoryAlertSink } from '../control/alerts.ts';
import { FileRunHistoryStore, InMemoryRunHistoryStore } from '../control/history.ts';
import { WorkflowRunner } from '../engine/runner.ts';
import { MapSecretProvider } from '../engine/templates.ts';

describe('Deterministic WorkflowRunner', () => {
  it('runs a multi-step saved workflow end to end with zero AI calls', async () => {
    const calls: Array<{ action: string; params: Record<string, unknown> }> = [];
    const mockHttp: Connector = {
      type: 'http',
      async execute(action, params) {
        calls.push({ action, params });
        if (action === 'get') {
          return { status: 200, body: { rows: 42, dataset: params.dataset } };
        }
        return { status: 201, body: { published: true, count: params.count } };
      },
    };

    const connectors = new ConnectorRegistry().register(mockHttp);
    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({ connectors, historyStore, alertSink });

    const savedText = defineWorkflow('etl-check', 'ETL Row Check')
      .input({ name: 'dataset', type: 'string', required: true })
      .step({
        id: 'extract',
        name: 'Extract row count',
        connector: 'http',
        action: 'get',
        params: { dataset: '{{inputs.dataset}}' },
      })
      .step({
        id: 'publish',
        name: 'Publish metric',
        connector: 'http',
        action: 'post',
        params: { count: '{{steps.extract.output.body.rows}}' },
      })
      .serialize();

    const run = await runner.runFromText(savedText, { dataset: 'daily_revenue' });

    assert.equal(run.status, 'succeeded');
    assert.equal(run.aiCalls, 0);
    assert.equal(run.aiCostUsd, 0);
    assert.equal(run.steps.length, 2);
    assert.equal(calls[1].params.count, 42);
    assert.equal(alertSink.events.length, 0);

    const saved = await historyStore.get(run.runId);
    assert.ok(saved, 'run record must be written to history store');
    assert.equal(saved.status, 'succeeded');
  });

  it('retries a transient failure and succeeds without raising an alert', async () => {
    let attempts = 0;
    const flaky: Connector = {
      type: 'http',
      async execute() {
        attempts += 1;
        if (attempts < 3) {
          throw new ConnectorError(`Temporary 503 on attempt ${attempts}`, { statusCode: 503 });
        }
        return { ok: true, attempts };
      },
    };

    const sleepDelays: number[] = [];
    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(flaky),
      historyStore,
      alertSink,
      sleep: async ms => {
        sleepDelays.push(ms);
      },
    });

    const wf = defineWorkflow('flaky-recover', 'Flaky Recovery')
      .step({
        id: 'fetch',
        name: 'Fetch flaky endpoint',
        connector: 'http',
        action: 'get',
        params: { url: 'https://flaky.example.test' },
        retry: { maxAttempts: 3, backoffMs: 100, backoffMultiplier: 2 },
      })
      .build();

    const run = await runner.run(wf);

    assert.equal(run.status, 'succeeded');
    assert.equal(run.steps[0].attempts.length, 3);
    assert.deepEqual(sleepDelays, [100, 200]);
    assert.equal(alertSink.events.length, 0);
  });

  it('retries a permanent failure, raises an alert, and writes a run history entry (never fails silently)', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'wf-history-'));
    try {
      const alwaysFails: Connector = {
        type: 'http',
        async execute() {
          throw new ConnectorError('Warehouse connection refused', { statusCode: 502 });
        },
      };

      const historyStore = new FileRunHistoryStore(tmpDir);
      const alertSink = new InMemoryAlertSink();
      const runner = new WorkflowRunner({
        connectors: new ConnectorRegistry().register(alwaysFails),
        historyStore,
        alertSink,
        sleep: async () => {},
      });

      const wf = defineWorkflow('failing-sync', 'Failing Sync')
        .step({
          id: 'query_warehouse',
          name: 'Query Warehouse',
          connector: 'http',
          action: 'post',
          params: { url: 'https://warehouse.example.test/query' },
          retry: { maxAttempts: 3, backoffMs: 10, backoffMultiplier: 2 },
        })
        .settings({
          alerts: { onFailure: true, channels: ['data-alerts'] },
        })
        .build();

      const run = await runner.run(wf);

      assert.equal(run.status, 'failed');
      assert.equal(run.steps[0].attempts.length, 3);
      assert.equal(alertSink.events.length, 1, 'must raise an alert on exhausted failure');
      assert.equal(alertSink.events[0].stepId, 'query_warehouse');
      assert.equal(alertSink.events[0].attemptCount, 3);
      assert.deepEqual(alertSink.events[0].channels, ['data-alerts']);

      const persisted = await historyStore.get(run.runId);
      assert.ok(persisted, 'failed run must be persisted to file history store');
      assert.equal(persisted.status, 'failed');
      assert.equal(persisted.steps[0].attempts.length, 3);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces per-step timeout and redacts secrets from run history and alerts', async () => {
    const secretVal = 'super_secret_warehouse_key_999';
    const leakySlowConnector: Connector = {
      type: 'http',
      async execute(_action, params) {
        // Simulate leaking the secret in an error message
        throw new ConnectorError(`Auth failed with header: ${String(params.auth)}`);
      },
    };

    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(leakySlowConnector),
      historyStore,
      alertSink,
      secretProvider: new MapSecretProvider({ WAREHOUSE_KEY: secretVal }),
      sleep: async () => {},
    });

    const wf = defineWorkflow('secret-redaction', 'Secret Redaction')
      .step({
        id: 'auth_step',
        name: 'Auth Step',
        connector: 'http',
        action: 'get',
        params: { auth: 'Bearer {{secrets.WAREHOUSE_KEY}}' },
        retry: { maxAttempts: 1, backoffMs: 0, backoffMultiplier: 1 },
      })
      .build();

    const run = await runner.run(wf);

    assert.equal(run.status, 'failed');
    assert.ok(!JSON.stringify(run).includes(secretVal), 'secret must not appear in run history');
    assert.ok(!JSON.stringify(alertSink.events).includes(secretVal), 'secret must not appear in alerts');
    assert.ok(alertSink.events[0].error.includes('[REDACTED]'));
  });

  it('aborts hung steps when timeoutMs is exceeded and raises an alert', async () => {
    const hungConnector: Connector = {
      type: 'http',
      async execute(_action, _params, ctx) {
        return new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      },
    };

    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(hungConnector),
      historyStore,
      alertSink,
      sleep: async () => {},
    });

    const wf = defineWorkflow('timeout-test', 'Timeout Test')
      .step({
        id: 'slow_step',
        name: 'Slow Step',
        connector: 'http',
        action: 'get',
        params: { url: 'https://slow.example.test' },
        timeoutMs: 30,
        retry: { maxAttempts: 2, backoffMs: 5, backoffMultiplier: 1 },
      })
      .build();

    const run = await runner.run(wf);

    assert.equal(run.status, 'failed');
    assert.equal(run.steps[0].attempts.length, 2);
    assert.match(run.steps[0].error ?? '', /timed out/i);
    assert.equal(alertSink.events.length, 1);
  });
});

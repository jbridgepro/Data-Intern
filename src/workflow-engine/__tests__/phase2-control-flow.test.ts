import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { serializeCanvasWorkflow, type CanvasGraph } from '../authoring/canvas.ts';
import { defineWorkflow } from '../authoring/code.ts';
import { ConnectorRegistry, type Connector } from '../connectors/types.ts';
import { InMemoryAlertSink } from '../control/alerts.ts';
import { InMemoryRunHistoryStore } from '../control/history.ts';
import { evaluateCondition } from '../engine/expressions.ts';
import { InMemoryWorkflowRegistry } from '../engine/registry.ts';
import { WorkflowRunner } from '../engine/runner.ts';

describe('Phase 2: Branching, Loops, and Sub-workflows', () => {
  it('evaluates safe boolean expressions with comparisons, contains, exists, && and ||', () => {
    const scope = {
      inputs: { env: 'prod', threshold: 100 },
      steps: { check: { output: { rows: 150, tags: ['kpi', 'finance'] } } },
    };

    assert.equal(evaluateCondition('steps.check.output.rows > inputs.threshold && inputs.env == "prod"', scope), true);
    assert.equal(evaluateCondition('steps.check.output.tags contains "finance"', scope), true);
    assert.equal(evaluateCondition('exists steps.check.output.rows', scope), true);
    assert.equal(evaluateCondition('inputs.env == "staging" || steps.check.output.rows >= 150', scope), true);
    assert.equal(evaluateCondition('!exists steps.check.output.missing', scope), true);
  });

  it('produces byte-identical saved files for branch + loop workflows from Code and Canvas', () => {
    const fromCode = defineWorkflow('branch-loop-parity', 'Branch & Loop Parity')
      .input({ name: 'tables', type: 'array', required: true })
      .input({ name: 'strict', type: 'boolean', required: true })
      .branch({
        id: 'mode_branch',
        name: 'Check strict mode',
        condition: 'inputs.strict == true',
        then: [
          {
            kind: 'loop',
            id: 'sync_loop',
            name: 'Sync each table',
            items: '{{inputs.tables}}',
            steps: [
              {
                id: 'sync_one',
                name: 'Sync table',
                connector: 'http',
                action: 'post',
                params: { url: 'https://warehouse.example.test/sync', body: { table: '{{loop.item}}' } },
              },
            ],
          },
        ],
      })
      .serialize();

    const graph: CanvasGraph = {
      workflowId: 'branch-loop-parity',
      workflowName: 'Branch & Loop Parity',
      inputs: [
        { name: 'strict', type: 'boolean', required: true },
        { name: 'tables', type: 'array', required: true },
      ],
      nodes: [
        { id: 't1', kind: 'trigger', position: { x: 0, y: 0 }, data: { type: 'manual' } },
        {
          id: 'mode_branch',
          kind: 'branch',
          position: { x: 240, y: 50 },
          data: {
            label: 'Check strict mode',
            condition: 'inputs.strict == true',
            then: [
              {
                id: 'sync_loop',
                kind: 'loop',
                position: { x: 480, y: 50 },
                data: {
                  label: 'Sync each table',
                  items: '{{inputs.tables}}',
                  steps: [
                    {
                      id: 'sync_one',
                      kind: 'step',
                      position: { x: 700, y: 50 },
                      data: {
                        label: 'Sync table',
                        connector: 'http',
                        action: 'post',
                        params: { body: { table: '{{loop.item}}' }, url: 'https://warehouse.example.test/sync' },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
      edges: [{ id: 'e1', source: 't1', target: 'mode_branch' }],
    };

    assert.equal(serializeCanvasWorkflow(graph), fromCode);
  });

  it('executes branch (then/else), when skip, and forEach loop deterministically', async () => {
    const executed: string[] = [];
    const mockHttp: Connector = {
      type: 'http',
      async execute(_action, params) {
        executed.push(String(params.tag));
        return { tag: params.tag, ok: true };
      },
    };

    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(mockHttp),
      historyStore: new InMemoryRunHistoryStore(),
      alertSink: new InMemoryAlertSink(),
    });

    const wf = defineWorkflow('analytics-router', 'Analytics Router')
      .input({ name: 'rowCount', type: 'number', required: true })
      .input({ name: 'regions', type: 'array', required: true })
      .step({
        id: 'optional_warmup',
        name: 'Warmup (skipped when rowCount <= 10)',
        connector: 'http',
        action: 'post',
        when: 'inputs.rowCount > 10',
        params: { tag: 'warmup' },
      })
      .branch({
        id: 'volume_branch',
        name: 'Route by row volume',
        condition: 'inputs.rowCount >= 100',
        then: [
          {
            id: 'high_vol',
            name: 'High volume alert',
            connector: 'http',
            action: 'post',
            params: { tag: 'high' },
          },
        ],
        else: [
          {
            id: 'normal_vol',
            name: 'Normal volume log',
            connector: 'http',
            action: 'post',
            params: { tag: 'normal' },
          },
        ],
      })
      .loop({
        id: 'region_loop',
        name: 'Refresh each region',
        items: '{{inputs.regions}}',
        steps: [
          {
            id: 'refresh_region',
            name: 'Refresh region',
            connector: 'http',
            action: 'post',
            params: { tag: 'region:{{loop.item}}:{{loop.index}}' },
          },
        ],
      })
      .build();

    const run = await runner.run(wf, { rowCount: 5, regions: ['us', 'eu', 'apac'] });

    assert.equal(run.status, 'succeeded');
    assert.equal(run.steps[0].status, 'skipped');
    assert.deepEqual(executed, ['normal', 'region:us:0', 'region:eu:1', 'region:apac:2']);
    assert.deepEqual((run.steps[2].output as { count: number }).count, 3);
  });

  it('executes sub-workflows and enforces maxCallDepth against cyclic recursion', async () => {
    const mockHttp: Connector = {
      type: 'http',
      async execute(_action, params) {
        return { doubled: Number(params.value) * 2 };
      },
    };

    const registry = new InMemoryWorkflowRegistry();
    const child = defineWorkflow('double-metric', 'Double Metric')
      .input({ name: 'n', type: 'number', required: true })
      .step({
        id: 'calc',
        name: 'Double value',
        connector: 'http',
        action: 'post',
        params: { value: '{{inputs.n}}' },
      })
      .build();

    const parent = defineWorkflow('parent-flow', 'Parent Flow')
      .input({ name: 'base', type: 'number', required: true })
      .subworkflow({
        id: 'call_child',
        name: 'Call double-metric',
        workflowId: 'double-metric',
        inputs: { n: '{{inputs.base}}' },
      })
      .build();

    // Cyclic workflow that calls itself
    const cyclic = defineWorkflow('self-loop', 'Self Loop')
      .subworkflow({
        id: 'recurse',
        name: 'Call self',
        workflowId: 'self-loop',
        inputs: {},
      })
      .build();

    registry.register(child).register(parent).register(cyclic);

    const historyStore = new InMemoryRunHistoryStore();
    const alertSink = new InMemoryAlertSink();
    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(mockHttp),
      historyStore,
      alertSink,
      workflowRegistry: registry,
      maxCallDepth: 3,
    });

    const okRun = await runner.run(parent, { base: 21 });
    assert.equal(okRun.status, 'succeeded');
    const subOut = okRun.steps[0].output as { steps: { calc: { doubled: number } } };
    assert.equal(subOut.steps.calc.doubled, 42);
    assert.ok(okRun.steps[0].childRunId);

    const cycleRun = await runner.run(cyclic);
    assert.equal(cycleRun.status, 'failed');
    assert.match(cycleRun.error ?? '', /max call depth/i);
    assert.ok(alertSink.events.length >= 1);
  });
});

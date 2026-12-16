import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defineWorkflow } from '../authoring/code.ts';
import { ConnectorRegistry } from '../connectors/types.ts';
import { InMemoryAlertSink } from '../control/alerts.ts';
import { validateFormSubmission, workflowToForm } from '../control/forms.ts';
import { InMemoryRunHistoryStore } from '../control/history.ts';
import { InMemoryTableStore, TableConnector } from '../control/tables.ts';
import { WorkflowRunner } from '../engine/runner.ts';
import { serializeWorkflow } from '../format/canonical.ts';
import { validateWorkflow } from '../format/schema.ts';
import { getWorkflowTemplate, WORKFLOW_TEMPLATES } from '../templates/catalog.ts';

describe('Phase 2: Templates, Tables, and Forms', () => {
  it('validates and canonically serializes all built-in analytics templates', () => {
    assert.ok(WORKFLOW_TEMPLATES.length >= 3);
    for (const tpl of WORKFLOW_TEMPLATES) {
      assert.deepEqual(validateWorkflow(tpl.workflow), [], `Template "${tpl.id}" must be valid`);
      const serialized = serializeWorkflow(tpl.workflow);
      assert.ok(serialized.includes(`"id": "${tpl.workflow.id}"`));
    }
    assert.ok(getWorkflowTemplate('daily-kpi-sync'));
  });

  it('inserts, queries, and updates structured Table rows via TableConnector inside WorkflowRunner', async () => {
    const tableStore = new InMemoryTableStore();
    await tableStore.defineTable({
      name: 'kpi_history',
      columns: [
        { name: 'date', type: 'string', required: true },
        { name: 'revenue', type: 'number', required: true },
        { name: 'status', type: 'string' },
      ],
    });

    const runner = new WorkflowRunner({
      connectors: new ConnectorRegistry().register(new TableConnector(tableStore)),
      historyStore: new InMemoryRunHistoryStore(),
      alertSink: new InMemoryAlertSink(),
    });

    const wf = defineWorkflow('table-ops', 'Table Ops')
      .input({ name: 'date', type: 'string', required: true })
      .input({ name: 'revenue', type: 'number', required: true })
      .step({
        id: 'insert_kpi',
        name: 'Insert KPI row',
        connector: 'table',
        action: 'insert',
        params: {
          table: 'kpi_history',
          data: { date: '{{inputs.date}}', revenue: '{{inputs.revenue}}', status: 'draft' },
        },
      })
      .step({
        id: 'publish_kpi',
        name: 'Mark KPI published',
        connector: 'table',
        action: 'update',
        params: {
          table: 'kpi_history',
          rowId: '{{steps.insert_kpi.output.id}}',
          patch: { status: 'published' },
        },
      })
      .step({
        id: 'query_published',
        name: 'Query published KPIs',
        connector: 'table',
        action: 'query',
        params: {
          table: 'kpi_history',
          filter: { status: 'published' },
        },
      })
      .build();

    const run = await runner.run(wf, { date: '2026-12-16', revenue: 9500 });
    assert.equal(run.status, 'succeeded', run.error);
    const queryOut = run.steps[2].output as { count: number; rows: Array<{ data: Record<string, unknown> }> };
    assert.equal(queryOut.count, 1);
    assert.equal(queryOut.rows[0].data.revenue, 9500);
    assert.equal(queryOut.rows[0].data.status, 'published');
  });

  it('generates FormDefinition from workflow inputs and validates submissions', () => {
    const tpl = getWorkflowTemplate('anomaly-alert-branch')!;
    const form = workflowToForm(tpl.workflow);

    assert.equal(form.workflowId, 'anomaly-alert-branch');
    assert.equal(form.fields.length, 2);
    assert.equal(form.fields.find(f => f.name === 'minExpectedRows')?.fieldType, 'number');

    const bad = validateFormSubmission(tpl.workflow, { minExpectedRows: 'not-a-number' });
    assert.equal(bad.valid, false);
    assert.equal(bad.errors.length, 2);

    const good = validateFormSubmission(tpl.workflow, {
      metricUrl: 'https://metrics.example.test/rows',
      minExpectedRows: '250',
    });
    assert.equal(good.valid, true);
    assert.deepEqual(good.values, {
      metricUrl: 'https://metrics.example.test/rows',
      minExpectedRows: 250,
    });
  });
});

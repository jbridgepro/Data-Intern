/**
 * Curated Data & Analytics starter workflow templates.
 * Every template compiles directly into the canonical SavedWorkflow format.
 */

import { defineWorkflow } from '../authoring/code.ts';
import type { SavedWorkflow } from '../format/types.ts';

export interface WorkflowTemplate {
  id: string;
  category: 'data-ops' | 'monitoring' | 'reporting';
  summary: string;
  workflow: SavedWorkflow;
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'daily-kpi-sync',
    category: 'reporting',
    summary: 'Fetch daily KPIs via OpenAPI and store a record in the kpi_history table.',
    workflow: defineWorkflow('daily-kpi-sync', 'Daily KPI Sync')
      .description('Fetch daily workspace KPIs via OpenAPI and log them into the kpi_history table.')
      .trigger({ type: 'schedule', config: { cron: '0 8 * * *' } })
      .input({ name: 'workspaceId', type: 'string', required: true, description: 'Analytics workspace ID' })
      .input({ name: 'reportDate', type: 'string', required: true, description: 'YYYY-MM-DD' })
      .step({
        id: 'fetch_kpis',
        name: 'Fetch daily KPIs',
        connector: 'openapi',
        action: 'analytics.getDailyMetrics',
        params: {
          workspaceId: '{{inputs.workspaceId}}',
          date: '{{inputs.reportDate}}',
          headers: { Authorization: 'Bearer {{secrets.ANALYTICS_API_TOKEN}}' },
        },
      })
      .step({
        id: 'record_kpi',
        name: 'Save KPI snapshot to table',
        connector: 'table',
        action: 'insert',
        params: {
          table: 'kpi_history',
          data: {
            date: '{{inputs.reportDate}}',
            workspaceId: '{{inputs.workspaceId}}',
            revenue: '{{steps.fetch_kpis.output.body.revenue}}',
          },
        },
      })
      .build(),
  },
  {
    id: 'anomaly-alert-branch',
    category: 'monitoring',
    summary: 'Check metric threshold and branch to pager alert or normal audit log.',
    workflow: defineWorkflow('anomaly-alert-branch', 'Metric Anomaly Branch')
      .description('Fetch latest metric count, branch on threshold breach, and record outcome.')
      .trigger({ type: 'schedule', config: { cron: '*/15 * * * *' } })
      .input({ name: 'metricUrl', type: 'string', required: true })
      .input({ name: 'minExpectedRows', type: 'number', required: true, defaultValue: 100 })
      .step({
        id: 'check_metric',
        name: 'Fetch row count metric',
        connector: 'http',
        action: 'get',
        params: { url: '{{inputs.metricUrl}}' },
      })
      .branch({
        id: 'threshold_branch',
        name: 'Evaluate row count threshold',
        condition: 'steps.check_metric.output.body.rows < inputs.minExpectedRows',
        then: [
          {
            id: 'log_anomaly',
            name: 'Record anomaly row',
            connector: 'table',
            action: 'insert',
            params: {
              table: 'anomalies',
              data: {
                status: 'breach',
                rows: '{{steps.check_metric.output.body.rows}}',
              },
            },
          },
        ],
        else: [
          {
            id: 'log_healthy',
            name: 'Record healthy check',
            connector: 'table',
            action: 'insert',
            params: {
              table: 'anomalies',
              data: {
                status: 'ok',
                rows: '{{steps.check_metric.output.body.rows}}',
              },
            },
          },
        ],
      })
      .build(),
  },
  {
    id: 'batch-table-backfill',
    category: 'data-ops',
    summary: 'Loop over a list of datasets and trigger a reusable backfill sub-workflow for each.',
    workflow: defineWorkflow('batch-table-backfill', 'Batch Dataset Backfill')
      .description('Iterate through datasets and run a standardized backfill sub-workflow for each.')
      .trigger({ type: 'manual' })
      .input({ name: 'datasets', type: 'array', required: true, description: 'List of dataset names' })
      .input({ name: 'startDate', type: 'string', required: true })
      .loop({
        id: 'dataset_loop',
        name: 'Backfill each dataset',
        items: '{{inputs.datasets}}',
        maxIterations: 100,
        onItemError: 'continue',
        steps: [
          {
            kind: 'subworkflow',
            id: 'run_single_backfill',
            name: 'Run single dataset backfill',
            workflowId: 'single-dataset-backfill',
            inputs: {
              dataset: '{{loop.item}}',
              startDate: '{{inputs.startDate}}',
            },
          },
        ],
      })
      .build(),
  },
];

export function getWorkflowTemplate(templateId: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find(t => t.id === templateId);
}

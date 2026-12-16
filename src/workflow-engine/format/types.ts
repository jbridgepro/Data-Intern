/**
 * Core types for the deterministic saved workflow format, authoring IR,
 * control-flow steps (branch, loop, subworkflow), run history, and alerting.
 * Zero React/DOM/Tauri dependencies.
 */

export type ConnectorType = 'http' | 'openapi' | 'mcp' | 'table';

export interface RetryPolicy {
  /** Total attempts including the initial run (>= 1). */
  maxAttempts: number;
  /** Initial delay before the first retry in milliseconds (>= 0). */
  backoffMs: number;
  /** Multiplier applied to backoffMs after each failed attempt (>= 1). */
  backoffMultiplier: number;
}

export interface TriggerSpec {
  type: 'manual' | 'schedule' | 'webhook';
  /** Cron expression (for schedule) or path/topic (for webhook). */
  config?: Record<string, unknown>;
}

export interface WorkflowInputSpec {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'object' | 'array';
  required: boolean;
  defaultValue?: unknown;
  description?: string;
}

export interface ConnectorStep {
  kind?: 'connector';
  id: string;
  name: string;
  connector: ConnectorType;
  /**
   * Connector-specific action:
   * - http: "request" | "get" | "post" | "put" | "patch" | "delete"
   * - openapi: "<connectorId>.<operationId>" or "<operationId>"
   * - mcp: "<serverId>.<toolName>" or "<toolName>"
   * - table: "insert" | "query" | "update"
   */
  action: string;
  params: Record<string, unknown>;
  /** Optional condition expression; if false, step is skipped cleanly. */
  when?: string;
  retry?: Partial<RetryPolicy>;
  timeoutMs?: number;
  continueOnError?: boolean;
}

export interface BranchStep {
  kind: 'branch';
  id: string;
  name: string;
  condition: string;
  then: WorkflowStep[];
  else?: WorkflowStep[];
  when?: string;
}

export interface LoopStep {
  kind: 'loop';
  id: string;
  name: string;
  /** Template expression resolving to an array, e.g. "{{inputs.tables}}" or "{{steps.list.output.items}}". */
  items: string;
  steps: WorkflowStep[];
  /** Safety cap on iterations (default 1000). */
  maxIterations?: number;
  onItemError?: 'stop' | 'continue';
  when?: string;
}

export interface SubworkflowStep {
  kind: 'subworkflow';
  id: string;
  name: string;
  workflowId: string;
  inputs: Record<string, unknown>;
  when?: string;
  continueOnError?: boolean;
}

export type WorkflowStep = ConnectorStep | BranchStep | LoopStep | SubworkflowStep;

export interface AlertConfig {
  onFailure: boolean;
  channels: string[];
}

export interface WorkflowSettings {
  defaultTimeoutMs: number;
  defaultRetry: RetryPolicy;
  alerts: AlertConfig;
  /** Monthly AI budget cap in USD (Phase 3 judgment steps). Always 0 AI calls in Phase 1-2. */
  aiBudgetCapUsd: number;
}

export interface SavedWorkflow {
  schemaVersion: '1.0';
  id: string;
  name: string;
  description: string;
  trigger: TriggerSpec;
  inputs: WorkflowInputSpec[];
  steps: WorkflowStep[];
  settings: WorkflowSettings;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface StepAttemptRecord {
  attempt: number;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'succeeded' | 'failed';
  output?: unknown;
  error?: string;
}

export interface StepRunRecord {
  stepId: string;
  stepName: string;
  kind?: 'connector' | 'branch' | 'loop' | 'subworkflow';
  connector?: ConnectorType;
  action?: string;
  status: 'succeeded' | 'failed' | 'skipped';
  attempts: StepAttemptRecord[];
  output?: unknown;
  error?: string;
  /** Nested step records for branch, loop, or subworkflow steps. */
  childSteps?: StepRunRecord[];
  /** Child run ID when kind === 'subworkflow'. */
  childRunId?: string;
}

export interface RunRecord {
  runId: string;
  workflowId: string;
  workflowName: string;
  status: 'succeeded' | 'failed';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  inputs: Record<string, unknown>;
  steps: StepRunRecord[];
  error?: string;
  /** Always 0 for deterministic runs; reserved for Phase 3 judgment steps. */
  aiCalls: number;
  /** Always 0 for deterministic runs; reserved for Phase 3 AI cost meter. */
  aiCostUsd: number;
}

export interface AlertEvent {
  alertId: string;
  severity: 'error' | 'warning';
  workflowId: string;
  workflowName: string;
  runId: string;
  stepId: string;
  stepName: string;
  attemptCount: number;
  error: string;
  channels: string[];
  timestamp: string;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: 3,
  backoffMs: 250,
  backoffMultiplier: 2,
};

export const DEFAULT_WORKFLOW_SETTINGS: WorkflowSettings = {
  defaultTimeoutMs: 10_000,
  defaultRetry: { ...DEFAULT_RETRY_POLICY },
  alerts: {
    onFailure: true,
    channels: ['default'],
  },
  aiBudgetCapUsd: 0,
};

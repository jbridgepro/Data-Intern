/**
 * Canonical normalization, serialization, and parsing for SavedWorkflow files.
 * Guarantees byte-for-byte identical plain-text output across all authoring paths
 * (Code SDK, visual Canvas, AI agent, Recorder) including branch, loop, and subworkflow steps.
 */

import { assertValidWorkflow } from './schema.ts';
import {
  DEFAULT_RETRY_POLICY,
  DEFAULT_WORKFLOW_SETTINGS,
  type BranchStep,
  type ConnectorStep,
  type LoopStep,
  type RetryPolicy,
  type SavedWorkflow,
  type SubworkflowStep,
  type WorkflowInputSpec,
  type WorkflowStep,
} from './types.ts';

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeValue(v);
      }
    }
    return sorted;
  }
  return value;
}

function normalizeRetry(retry?: Partial<RetryPolicy>): Partial<RetryPolicy> | undefined {
  if (!retry) return undefined;
  const out: Partial<RetryPolicy> = {};
  if (retry.maxAttempts !== undefined) out.maxAttempts = retry.maxAttempts;
  if (retry.backoffMs !== undefined) out.backoffMs = retry.backoffMs;
  if (retry.backoffMultiplier !== undefined) out.backoffMultiplier = retry.backoffMultiplier;
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeStep(step: WorkflowStep): WorkflowStep {
  if (step.kind === 'branch') {
    const out: BranchStep = {
      kind: 'branch',
      id: step.id.trim(),
      name: step.name.trim(),
      condition: step.condition.trim(),
      then: (step.then ?? []).map(normalizeStep),
    };
    if (step.else && step.else.length > 0) {
      out.else = step.else.map(normalizeStep);
    }
    if (step.when?.trim()) out.when = step.when.trim();
    return out;
  }

  if (step.kind === 'loop') {
    const out: LoopStep = {
      kind: 'loop',
      id: step.id.trim(),
      name: step.name.trim(),
      items: step.items.trim(),
      steps: (step.steps ?? []).map(normalizeStep),
    };
    if (step.maxIterations !== undefined) out.maxIterations = step.maxIterations;
    if (step.onItemError) out.onItemError = step.onItemError;
    if (step.when?.trim()) out.when = step.when.trim();
    return out;
  }

  if (step.kind === 'subworkflow') {
    const out: SubworkflowStep = {
      kind: 'subworkflow',
      id: step.id.trim(),
      name: step.name.trim(),
      workflowId: step.workflowId.trim(),
      inputs: (canonicalizeValue(step.inputs ?? {}) as Record<string, unknown>) ?? {},
    };
    if (step.when?.trim()) out.when = step.when.trim();
    if (step.continueOnError) out.continueOnError = true;
    return out;
  }

  const out: ConnectorStep = {
    id: step.id.trim(),
    name: step.name.trim(),
    connector: step.connector,
    action: step.action.trim(),
    params: (canonicalizeValue(step.params ?? {}) as Record<string, unknown>) ?? {},
  };
  if (step.when?.trim()) out.when = step.when.trim();
  const retry = normalizeRetry(step.retry);
  if (retry) out.retry = retry;
  if (step.timeoutMs !== undefined) out.timeoutMs = step.timeoutMs;
  if (step.continueOnError) out.continueOnError = true;
  return out;
}

function normalizeInput(input: WorkflowInputSpec): WorkflowInputSpec {
  const out: WorkflowInputSpec = {
    name: input.name.trim(),
    type: input.type,
    required: Boolean(input.required),
  };
  if (input.defaultValue !== undefined) out.defaultValue = canonicalizeValue(input.defaultValue);
  if (input.description?.trim()) out.description = input.description.trim();
  return out;
}

export function normalizeWorkflow(workflow: SavedWorkflow): SavedWorkflow {
  const triggerConfig =
    workflow.trigger.config && Object.keys(workflow.trigger.config).length > 0
      ? (canonicalizeValue(workflow.trigger.config) as Record<string, unknown>)
      : undefined;

  const settings = {
    defaultTimeoutMs: workflow.settings?.defaultTimeoutMs ?? DEFAULT_WORKFLOW_SETTINGS.defaultTimeoutMs,
    defaultRetry: {
      maxAttempts: workflow.settings?.defaultRetry?.maxAttempts ?? DEFAULT_RETRY_POLICY.maxAttempts,
      backoffMs: workflow.settings?.defaultRetry?.backoffMs ?? DEFAULT_RETRY_POLICY.backoffMs,
      backoffMultiplier: workflow.settings?.defaultRetry?.backoffMultiplier ?? DEFAULT_RETRY_POLICY.backoffMultiplier,
    },
    alerts: {
      onFailure: workflow.settings?.alerts?.onFailure ?? DEFAULT_WORKFLOW_SETTINGS.alerts.onFailure,
      channels: [...(workflow.settings?.alerts?.channels ?? DEFAULT_WORKFLOW_SETTINGS.alerts.channels)].sort(),
    },
    aiBudgetCapUsd: workflow.settings?.aiBudgetCapUsd ?? DEFAULT_WORKFLOW_SETTINGS.aiBudgetCapUsd,
  };

  const inputs = [...(workflow.inputs ?? [])]
    .map(normalizeInput)
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    schemaVersion: '1.0',
    id: workflow.id.trim(),
    name: workflow.name.trim(),
    description: (workflow.description ?? '').trim(),
    trigger: triggerConfig ? { type: workflow.trigger.type, config: triggerConfig } : { type: workflow.trigger.type },
    inputs,
    steps: (workflow.steps ?? []).map(normalizeStep),
    settings,
  };
}

export function serializeWorkflow(workflow: SavedWorkflow): string {
  const normalized = normalizeWorkflow(workflow);
  assertValidWorkflow(normalized);
  const canonical = canonicalizeValue(normalized);
  return `${JSON.stringify(canonical, null, 2)}\n`;
}

export function parseWorkflow(text: string): SavedWorkflow {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Failed to parse workflow JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const normalized = normalizeWorkflow(raw as SavedWorkflow);
  assertValidWorkflow(normalized);
  return normalized;
}

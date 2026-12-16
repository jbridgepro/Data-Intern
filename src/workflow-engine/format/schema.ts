/**
 * Schema validation and secret-leak guard for SavedWorkflow files.
 * Validates connector steps, branch steps, loop steps, subworkflow steps,
 * condition syntax, template references, and rejects literal secrets.
 */

import { validateConditionSyntax } from '../engine/expressions.ts';
import type { ConnectorType, SavedWorkflow, ValidationIssue, WorkflowStep } from './types.ts';

const VALID_CONNECTORS = new Set<ConnectorType>(['http', 'openapi', 'mcp', 'table']);
const VALID_TRIGGERS = new Set(['manual', 'schedule', 'webhook']);
const REF_PATTERN = /\{\{\s*([\w.-]+)\s*\}\}/g;
const WHOLE_SECRET_REF = /^\{\{\s*secrets\.[\w.-]+\s*\}\}$/;

const LITERAL_SECRET_VALUE_PATTERNS: RegExp[] = [
  /^Bearer\s+(?!\{\{\s*secrets\.)\S{8,}/i,
  /^Basic\s+(?!\{\{\s*secrets\.)[A-Za-z0-9+/=]{8,}/i,
  /\bsk-[A-Za-z0-9_-]{16,}\b/,
  /\bghp_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

const SENSITIVE_KEY_PATTERN = /(api[_-]?key|secret|token|password|passwd|authorization|private[_-]?key)/i;

function scanForHardcodedSecrets(value: unknown, path: string, issues: ValidationIssue[], parentKey?: string): void {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (WHOLE_SECRET_REF.test(trimmed)) return;

    for (const pattern of LITERAL_SECRET_VALUE_PATTERNS) {
      if (pattern.test(trimmed)) {
        issues.push({
          path,
          message: 'Possible hardcoded secret detected. Use a {{secrets.KEY}} reference instead of a literal credential.',
        });
        return;
      }
    }

    if (parentKey && SENSITIVE_KEY_PATTERN.test(parentKey) && trimmed.length > 0 && !/\{\{\s*secrets\./.test(trimmed)) {
      issues.push({
        path,
        message: `Sensitive field "${parentKey}" must use a {{secrets.KEY}} reference instead of a literal value.`,
      });
    }
    return;
  }

  if (Array.isArray(value)) {
    value.forEach((item, idx) => scanForHardcodedSecrets(item, `${path}[${idx}]`, issues));
    return;
  }

  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      scanForHardcodedSecrets(v, `${path}.${k}`, issues, k);
    }
  }
}

function collectRefs(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    for (const match of value.matchAll(REF_PATTERN)) {
      out.push(match[1]);
    }
  } else if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectRefs(v, out);
  }
  return out;
}

function validateRefs(
  refs: string[],
  basePath: string,
  stepId: string,
  declaredInputs: Set<string>,
  seenStepIds: Set<string>,
  insideLoop: boolean,
  issues: ValidationIssue[],
): void {
  for (const ref of refs) {
    const parts = ref.split('.');
    const root = parts[0];
    if (root === 'inputs') {
      const inputName = parts[1];
      if (!inputName || !declaredInputs.has(inputName)) {
        issues.push({ path: basePath, message: `Reference "{{${ref}}}" points to undeclared input "${inputName ?? ''}".` });
      }
    } else if (root === 'steps') {
      const refStepId = parts[1];
      if (!refStepId || !seenStepIds.has(refStepId)) {
        issues.push({
          path: basePath,
          message: `Reference "{{${ref}}}" points to step "${refStepId ?? ''}" which has not run before "${stepId}".`,
        });
      }
    } else if (root === 'secrets') {
      if (!parts[1]) {
        issues.push({ path: basePath, message: `Reference "{{${ref}}}" must specify a secret key name.` });
      }
    } else if (root === 'loop') {
      if (!insideLoop) {
        issues.push({ path: basePath, message: `Reference "{{${ref}}}" is only valid inside a loop step.` });
      }
    } else {
      issues.push({
        path: basePath,
        message: `Unknown reference root "{{${ref}}}". Use inputs.*, steps.<id>.*, loop.*, or secrets.*.`,
      });
    }
  }
}

function validateStepList(
  steps: WorkflowStep[],
  basePath: string,
  declaredInputs: Set<string>,
  parentSeenIds: Set<string>,
  allStepIds: Set<string>,
  insideLoop: boolean,
  issues: ValidationIssue[],
): void {
  const localSeen = new Set<string>(parentSeenIds);

  for (const [i, step] of steps.entries()) {
    const p = `${basePath}[${i}]`;
    if (!step.id?.trim()) {
      issues.push({ path: `${p}.id`, message: 'Step id is required.' });
    } else if (allStepIds.has(step.id)) {
      issues.push({ path: `${p}.id`, message: `Duplicate step id "${step.id}".` });
    } else {
      allStepIds.add(step.id);
    }

    if (!step.name?.trim()) {
      issues.push({ path: `${p}.name`, message: 'Step name is required.' });
    }

    if (step.when !== undefined) {
      const condErr = validateConditionSyntax(step.when);
      if (condErr) issues.push({ path: `${p}.when`, message: condErr });
    }

    if (step.kind === 'branch') {
      const condErr = validateConditionSyntax(step.condition ?? '');
      if (condErr) issues.push({ path: `${p}.condition`, message: condErr });
      if (!Array.isArray(step.then) || step.then.length === 0) {
        issues.push({ path: `${p}.then`, message: 'Branch step must have at least one step in "then".' });
      } else {
        validateStepList(step.then, `${p}.then`, declaredInputs, localSeen, allStepIds, insideLoop, issues);
      }
      if (step.else && step.else.length > 0) {
        validateStepList(step.else, `${p}.else`, declaredInputs, localSeen, allStepIds, insideLoop, issues);
      }
    } else if (step.kind === 'loop') {
      if (!step.items?.trim()) {
        issues.push({ path: `${p}.items`, message: 'Loop step requires an "items" template expression.' });
      } else {
        validateRefs(collectRefs(step.items), `${p}.items`, step.id, declaredInputs, localSeen, insideLoop, issues);
      }
      if (step.maxIterations !== undefined && step.maxIterations < 1) {
        issues.push({ path: `${p}.maxIterations`, message: 'Loop maxIterations must be >= 1.' });
      }
      if (!Array.isArray(step.steps) || step.steps.length === 0) {
        issues.push({ path: `${p}.steps`, message: 'Loop step must have at least one body step.' });
      } else {
        validateStepList(step.steps, `${p}.steps`, declaredInputs, localSeen, allStepIds, true, issues);
      }
    } else if (step.kind === 'subworkflow') {
      if (!step.workflowId?.trim()) {
        issues.push({ path: `${p}.workflowId`, message: 'Subworkflow step requires a workflowId.' });
      }
      scanForHardcodedSecrets(step.inputs ?? {}, `${p}.inputs`, issues);
      validateRefs(collectRefs(step.inputs ?? {}), `${p}.inputs`, step.id, declaredInputs, localSeen, insideLoop, issues);
    } else {
      // Connector step (default)
      if (!VALID_CONNECTORS.has(step.connector)) {
        issues.push({ path: `${p}.connector`, message: `Unsupported connector "${String(step.connector)}".` });
      }
      if (!step.action?.trim()) {
        issues.push({ path: `${p}.action`, message: 'Step action is required.' });
      }
      if (step.timeoutMs !== undefined && step.timeoutMs <= 0) {
        issues.push({ path: `${p}.timeoutMs`, message: 'Step timeoutMs must be > 0.' });
      }
      if (step.retry?.maxAttempts !== undefined && step.retry.maxAttempts < 1) {
        issues.push({ path: `${p}.retry.maxAttempts`, message: 'Step retry.maxAttempts must be >= 1.' });
      }
      scanForHardcodedSecrets(step.params ?? {}, `${p}.params`, issues);
      validateRefs(collectRefs(step.params ?? {}), `${p}.params`, step.id, declaredInputs, localSeen, insideLoop, issues);
    }

    if (step.id) localSeen.add(step.id);
  }
}

export function validateWorkflow(workflow: SavedWorkflow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (workflow.schemaVersion !== '1.0') {
    issues.push({ path: 'schemaVersion', message: `Unsupported schemaVersion "${String(workflow.schemaVersion)}"; expected "1.0".` });
  }
  if (!workflow.id?.trim()) {
    issues.push({ path: 'id', message: 'Workflow id is required.' });
  }
  if (!workflow.name?.trim()) {
    issues.push({ path: 'name', message: 'Workflow name is required.' });
  }
  if (!workflow.trigger || !VALID_TRIGGERS.has(workflow.trigger.type)) {
    issues.push({ path: 'trigger.type', message: 'Trigger type must be manual, schedule, or webhook.' });
  }
  if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
    issues.push({ path: 'steps', message: 'Workflow must contain at least one step.' });
  }

  const declaredInputs = new Set<string>();
  for (const [i, input] of (workflow.inputs ?? []).entries()) {
    if (!input.name?.trim()) {
      issues.push({ path: `inputs[${i}].name`, message: 'Input name is required.' });
    } else if (declaredInputs.has(input.name)) {
      issues.push({ path: `inputs[${i}].name`, message: `Duplicate input name "${input.name}".` });
    } else {
      declaredInputs.add(input.name);
    }
  }

  const settings = workflow.settings;
  if (!settings || typeof settings.defaultTimeoutMs !== 'number' || settings.defaultTimeoutMs <= 0) {
    issues.push({ path: 'settings.defaultTimeoutMs', message: 'defaultTimeoutMs must be a positive number.' });
  }
  if (!settings?.defaultRetry || settings.defaultRetry.maxAttempts < 1) {
    issues.push({ path: 'settings.defaultRetry.maxAttempts', message: 'defaultRetry.maxAttempts must be >= 1.' });
  }
  if (settings && (typeof settings.aiBudgetCapUsd !== 'number' || settings.aiBudgetCapUsd < 0)) {
    issues.push({ path: 'settings.aiBudgetCapUsd', message: 'aiBudgetCapUsd must be >= 0.' });
  }

  validateStepList(workflow.steps ?? [], 'steps', declaredInputs, new Set<string>(), new Set<string>(), false, issues);

  return issues;
}

export function assertValidWorkflow(workflow: SavedWorkflow): void {
  const issues = validateWorkflow(workflow);
  if (issues.length > 0) {
    const summary = issues.map(i => `${i.path}: ${i.message}`).join('; ');
    throw new Error(`Invalid workflow "${workflow.id || '<unnamed>'}": ${summary}`);
  }
}

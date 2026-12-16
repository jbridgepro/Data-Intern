/**
 * Deterministic WorkflowRunner:
 * - Reads only SavedWorkflow files/objects
 * - Makes ZERO AI calls (aiCalls === 0, aiCostUsd === 0)
 * - Supports connector steps, conditional `when` guards, `branch` (if/then/else),
 *   `loop` (forEach with iteration cap), and `subworkflow` (with recursion depth guard)
 * - Enforces per-step timeouts and exponential-backoff retries
 * - Never fails silently: emits an AlertEvent AND writes a RunRecord on failure
 * - Redacts all resolved secret values from run history and alert payloads
 */

import crypto from 'node:crypto';
import type { ConnectorRegistry } from '../connectors/types.ts';
import { ConnectorError } from '../connectors/types.ts';
import type { AlertSink } from '../control/alerts.ts';
import type { RunHistoryStore } from '../control/history.ts';
import { normalizeWorkflow, parseWorkflow } from '../format/canonical.ts';
import { assertValidWorkflow } from '../format/schema.ts';
import type {
  AlertEvent,
  BranchStep,
  ConnectorStep,
  LoopStep,
  RetryPolicy,
  RunRecord,
  SavedWorkflow,
  StepAttemptRecord,
  StepRunRecord,
  SubworkflowStep,
  WorkflowStep,
} from '../format/types.ts';
import { evaluateCondition } from './expressions.ts';
import type { WorkflowRegistry } from './registry.ts';
import {
  MapSecretProvider,
  redactSecrets,
  resolveTemplates,
  type SecretProvider,
} from './templates.ts';

export interface WorkflowRunnerOptions {
  connectors: ConnectorRegistry;
  historyStore: RunHistoryStore;
  alertSink: AlertSink;
  secretProvider?: SecretProvider;
  workflowRegistry?: WorkflowRegistry;
  /** Maximum nested subworkflow call depth (default 5). */
  maxCallDepth?: number;
  /** Optional sleep function for deterministic/fast retry testing. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_MAX_LOOP_ITERATIONS = 1000;
const DEFAULT_MAX_CALL_DEPTH = 5;

const defaultSleep = (ms: number): Promise<void> =>
  ms <= 0 ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms));

function mergeRetryPolicy(base: RetryPolicy, override?: Partial<RetryPolicy>): RetryPolicy {
  return {
    maxAttempts: override?.maxAttempts ?? base.maxAttempts,
    backoffMs: override?.backoffMs ?? base.backoffMs,
    backoffMultiplier: override?.backoffMultiplier ?? base.backoffMultiplier,
  };
}

function resolveInputs(workflow: SavedWorkflow, provided: Record<string, unknown>): Record<string, unknown> {
  const resolved: Record<string, unknown> = { ...provided };
  for (const spec of workflow.inputs) {
    if (resolved[spec.name] === undefined) {
      if (spec.defaultValue !== undefined) {
        resolved[spec.name] = spec.defaultValue;
      } else if (spec.required) {
        throw new Error(`Missing required workflow input "${spec.name}".`);
      }
    }
  }
  return resolved;
}

interface ExecutionState {
  workflow: SavedWorkflow;
  runId: string;
  inputs: Record<string, unknown>;
  stepOutputs: Record<string, { output: unknown }>;
  usedSecrets: Set<string>;
  callDepth: number;
  loop?: { item: unknown; index: number };
}

export class WorkflowRunner {
  private readonly connectors: ConnectorRegistry;
  private readonly historyStore: RunHistoryStore;
  private readonly alertSink: AlertSink;
  private readonly secretProvider: SecretProvider;
  private readonly workflowRegistry?: WorkflowRegistry;
  private readonly maxCallDepth: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: WorkflowRunnerOptions) {
    this.connectors = options.connectors;
    this.historyStore = options.historyStore;
    this.alertSink = options.alertSink;
    this.secretProvider = options.secretProvider ?? new MapSecretProvider();
    this.workflowRegistry = options.workflowRegistry;
    this.maxCallDepth = options.maxCallDepth ?? DEFAULT_MAX_CALL_DEPTH;
    this.sleep = options.sleep ?? defaultSleep;
  }

  async runFromText(
    workflowText: string,
    inputs: Record<string, unknown> = {},
  ): Promise<RunRecord> {
    const workflow = parseWorkflow(workflowText);
    return this.run(workflow, inputs);
  }

  async run(
    rawWorkflow: SavedWorkflow,
    rawInputs: Record<string, unknown> = {},
  ): Promise<RunRecord> {
    return this.runInternal(rawWorkflow, rawInputs, 0);
  }

  private async runInternal(
    rawWorkflow: SavedWorkflow,
    rawInputs: Record<string, unknown>,
    callDepth: number,
  ): Promise<RunRecord> {
    const workflow = normalizeWorkflow(rawWorkflow);
    assertValidWorkflow(workflow);

    const runId = `run_${crypto.randomUUID()}`;
    const runStartMs = Date.now();
    const startedAt = new Date(runStartMs).toISOString();
    const usedSecrets = new Set<string>();
    const resolvedInputs = resolveInputs(workflow, rawInputs);

    const state: ExecutionState = {
      workflow,
      runId,
      inputs: resolvedInputs,
      stepOutputs: {},
      usedSecrets,
      callDepth,
    };

    const { records: stepRecords, error: runError } = await this.executeStepList(workflow.steps, state);

    const runEndMs = Date.now();
    const record: RunRecord = {
      runId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      status: runError ? 'failed' : 'succeeded',
      startedAt,
      finishedAt: new Date(runEndMs).toISOString(),
      durationMs: runEndMs - runStartMs,
      inputs: redactSecrets(resolvedInputs, usedSecrets),
      steps: stepRecords,
      ...(runError ? { error: redactSecrets(runError, usedSecrets) } : {}),
      aiCalls: 0,
      aiCostUsd: 0,
    };

    await this.historyStore.save(record);
    return record;
  }

  private async emitFailureAlert(
    state: ExecutionState,
    step: WorkflowStep,
    attemptCount: number,
    error: string,
    severity: 'error' | 'warning' = 'error',
  ): Promise<void> {
    if (!state.workflow.settings.alerts.onFailure) return;
    const alertEvent: AlertEvent = {
      alertId: `alert_${crypto.randomUUID()}`,
      severity,
      workflowId: state.workflow.id,
      workflowName: state.workflow.name,
      runId: state.runId,
      stepId: step.id,
      stepName: step.name,
      attemptCount,
      error: redactSecrets(error, state.usedSecrets),
      channels: state.workflow.settings.alerts.channels,
      timestamp: new Date().toISOString(),
    };
    await this.alertSink.send(alertEvent);
  }

  private async executeStepList(
    steps: WorkflowStep[],
    state: ExecutionState,
  ): Promise<{ records: StepRunRecord[]; error?: string }> {
    const records: StepRunRecord[] = [];

    for (const step of steps) {
      if (step.when) {
        let shouldRun = false;
        try {
          shouldRun = evaluateCondition(step.when, {
            inputs: state.inputs,
            steps: state.stepOutputs,
            loop: state.loop,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          records.push({
            stepId: step.id,
            stepName: step.name,
            kind: step.kind ?? 'connector',
            status: 'failed',
            attempts: [],
            error: msg,
          });
          await this.emitFailureAlert(state, step, 1, msg);
          return { records, error: `Step "${step.id}" condition error: ${msg}` };
        }

        if (!shouldRun) {
          records.push({
            stepId: step.id,
            stepName: step.name,
            kind: step.kind ?? 'connector',
            ...(step.kind === undefined || step.kind === 'connector'
              ? { connector: step.connector, action: step.action }
              : {}),
            status: 'skipped',
            attempts: [],
          });
          continue;
        }
      }

      if (step.kind === 'branch') {
        const res = await this.executeBranchStep(step, state);
        records.push(res.record);
        if (res.error) return { records, error: res.error };
      } else if (step.kind === 'loop') {
        const res = await this.executeLoopStep(step, state);
        records.push(res.record);
        if (res.error) return { records, error: res.error };
      } else if (step.kind === 'subworkflow') {
        const res = await this.executeSubworkflowStep(step, state);
        records.push(res.record);
        if (res.error) return { records, error: res.error };
      } else {
        const res = await this.executeConnectorStep(step, state);
        records.push(res.record);
        if (res.error) return { records, error: res.error };
      }
    }

    return { records };
  }

  private async executeBranchStep(
    step: BranchStep,
    state: ExecutionState,
  ): Promise<{ record: StepRunRecord; error?: string }> {
    let matched = false;
    try {
      matched = evaluateCondition(step.condition, {
        inputs: state.inputs,
        steps: state.stepOutputs,
        loop: state.loop,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'branch',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: `Branch "${step.id}" condition error: ${msg}`,
      };
    }

    const chosenSteps = matched ? step.then : (step.else ?? []);
    const chosenBranch = matched ? 'then' : step.else && step.else.length > 0 ? 'else' : 'none';
    const childResult = await this.executeStepList(chosenSteps, state);

    const output = { branch: chosenBranch, matched };
    state.stepOutputs[step.id] = { output };

    return {
      record: {
        stepId: step.id,
        stepName: step.name,
        kind: 'branch',
        status: childResult.error ? 'failed' : 'succeeded',
        attempts: [],
        output,
        childSteps: childResult.records,
        ...(childResult.error ? { error: childResult.error } : {}),
      },
      error: childResult.error,
    };
  }

  private async executeLoopStep(
    step: LoopStep,
    state: ExecutionState,
  ): Promise<{ record: StepRunRecord; error?: string }> {
    let resolvedItems: unknown;
    try {
      const res = await resolveTemplates(
        step.items,
        { inputs: state.inputs, steps: state.stepOutputs, loop: state.loop },
        this.secretProvider,
        state.usedSecrets,
      );
      resolvedItems = res.resolved;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'loop',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: `Loop "${step.id}" failed to resolve items: ${msg}`,
      };
    }

    if (!Array.isArray(resolvedItems)) {
      const msg = `Loop "${step.id}" expected an array for items, received ${typeof resolvedItems}.`;
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'loop',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: msg,
      };
    }

    const maxIterations = step.maxIterations ?? DEFAULT_MAX_LOOP_ITERATIONS;
    if (resolvedItems.length > maxIterations) {
      const msg = `Loop "${step.id}" has ${resolvedItems.length} items, exceeding maxIterations (${maxIterations}).`;
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'loop',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: msg,
      };
    }

    const allChildSteps: StepRunRecord[] = [];
    const iterationOutputs: unknown[] = [];
    let loopError: string | undefined;

    for (let index = 0; index < resolvedItems.length; index++) {
      const item = resolvedItems[index];
      const iterState: ExecutionState = {
        ...state,
        stepOutputs: { ...state.stepOutputs },
        loop: { item, index },
      };

      const iterRes = await this.executeStepList(step.steps, iterState);
      allChildSteps.push(...iterRes.records);

      if (iterRes.error) {
        if (step.onItemError === 'continue') {
          iterationOutputs.push({ index, item, error: iterRes.error });
          continue;
        }
        loopError = `Loop "${step.id}" failed on iteration ${index}: ${iterRes.error}`;
        break;
      }

      const lastStep = step.steps[step.steps.length - 1];
      iterationOutputs.push(lastStep ? iterState.stepOutputs[lastStep.id]?.output : undefined);
    }

    const output = { count: iterationOutputs.length, items: iterationOutputs };
    state.stepOutputs[step.id] = { output };

    return {
      record: {
        stepId: step.id,
        stepName: step.name,
        kind: 'loop',
        status: loopError ? 'failed' : 'succeeded',
        attempts: [],
        output: redactSecrets(output, state.usedSecrets),
        childSteps: allChildSteps,
        ...(loopError ? { error: redactSecrets(loopError, state.usedSecrets) } : {}),
      },
      error: loopError,
    };
  }

  private async executeSubworkflowStep(
    step: SubworkflowStep,
    state: ExecutionState,
  ): Promise<{ record: StepRunRecord; error?: string }> {
    if (state.callDepth >= this.maxCallDepth) {
      const msg = `Subworkflow "${step.workflowId}" exceeded max call depth (${this.maxCallDepth}).`;
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'subworkflow',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: step.continueOnError ? undefined : msg,
      };
    }

    const childWorkflow = await this.workflowRegistry?.get(step.workflowId);
    if (!childWorkflow) {
      const msg = `Subworkflow "${step.workflowId}" not found in WorkflowRegistry.`;
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'subworkflow',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: step.continueOnError ? undefined : msg,
      };
    }

    let resolvedChildInputs: Record<string, unknown>;
    try {
      const res = await resolveTemplates(
        step.inputs,
        { inputs: state.inputs, steps: state.stepOutputs, loop: state.loop },
        this.secretProvider,
        state.usedSecrets,
      );
      resolvedChildInputs = res.resolved as Record<string, unknown>;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.emitFailureAlert(state, step, 1, msg);
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'subworkflow',
          status: 'failed',
          attempts: [],
          error: msg,
        },
        error: step.continueOnError ? undefined : msg,
      };
    }

    const childRun = await this.runInternal(childWorkflow, resolvedChildInputs, state.callDepth + 1);
    const childStepOutputs: Record<string, unknown> = {};
    for (const s of childRun.steps) {
      if (s.output !== undefined) childStepOutputs[s.stepId] = s.output;
    }

    const output = {
      runId: childRun.runId,
      status: childRun.status,
      steps: childStepOutputs,
    };
    state.stepOutputs[step.id] = { output };

    if (childRun.status === 'failed') {
      const msg = `Subworkflow "${step.workflowId}" (${childRun.runId}) failed: ${childRun.error ?? 'unknown error'}`;
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'subworkflow',
          status: 'failed',
          attempts: [],
          childRunId: childRun.runId,
          childSteps: childRun.steps,
          output,
          error: msg,
        },
        error: step.continueOnError ? undefined : msg,
      };
    }

    return {
      record: {
        stepId: step.id,
        stepName: step.name,
        kind: 'subworkflow',
        status: 'succeeded',
        attempts: [],
        childRunId: childRun.runId,
        childSteps: childRun.steps,
        output,
      },
    };
  }

  private async executeConnectorStep(
    step: ConnectorStep,
    state: ExecutionState,
  ): Promise<{ record: StepRunRecord; error?: string }> {
    const retry = mergeRetryPolicy(state.workflow.settings.defaultRetry, step.retry);
    const timeoutMs = step.timeoutMs ?? state.workflow.settings.defaultTimeoutMs;
    const attempts: StepAttemptRecord[] = [];
    let succeeded = false;
    let finalOutput: unknown;
    let lastError = 'Unknown error';

    for (let attempt = 1; attempt <= retry.maxAttempts; attempt++) {
      const attemptStartMs = Date.now();
      const attemptStartedAt = new Date(attemptStartMs).toISOString();
      const controller = new AbortController();
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort(new Error(`Step "${step.id}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      try {
        const { resolved } = await resolveTemplates(
          step.params,
          { inputs: state.inputs, steps: state.stepOutputs, loop: state.loop },
          this.secretProvider,
          state.usedSecrets,
        );
        const connector = this.connectors.get(step.connector);
        const execPromise = connector.execute(
          step.action,
          resolved as Record<string, unknown>,
          {
            workflowId: state.workflow.id,
            runId: state.runId,
            stepId: step.id,
            attempt,
            signal: controller.signal,
          },
        );

        const output = await new Promise<unknown>((resolve, reject) => {
          const onAbort = () => {
            reject(new ConnectorError(`Step "${step.id}" timed out after ${timeoutMs}ms`, { retryable: true }));
          };
          if (controller.signal.aborted) {
            onAbort();
            return;
          }
          controller.signal.addEventListener('abort', onAbort, { once: true });
          execPromise.then(
            val => {
              controller.signal.removeEventListener('abort', onAbort);
              resolve(val);
            },
            err => {
              controller.signal.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        });

        const attemptEndMs = Date.now();
        finalOutput = output;
        succeeded = true;
        attempts.push({
          attempt,
          startedAt: attemptStartedAt,
          finishedAt: new Date(attemptEndMs).toISOString(),
          durationMs: attemptEndMs - attemptStartMs,
          status: 'succeeded',
          output: redactSecrets(output, state.usedSecrets),
        });
        break;
      } catch (err) {
        const attemptEndMs = Date.now();
        const rawMessage = timedOut
          ? `Step "${step.id}" timed out after ${timeoutMs}ms`
          : err instanceof Error
            ? err.message
            : String(err);
        lastError = redactSecrets(rawMessage, state.usedSecrets);
        attempts.push({
          attempt,
          startedAt: attemptStartedAt,
          finishedAt: new Date(attemptEndMs).toISOString(),
          durationMs: attemptEndMs - attemptStartMs,
          status: 'failed',
          error: lastError,
        });

        const retryable = err instanceof ConnectorError ? err.retryable : true;
        if (!retryable || attempt >= retry.maxAttempts) {
          break;
        }

        const delayMs = Math.round(retry.backoffMs * Math.pow(retry.backoffMultiplier, attempt - 1));
        await this.sleep(delayMs);
      } finally {
        clearTimeout(timer);
      }
    }

    if (succeeded) {
      state.stepOutputs[step.id] = { output: finalOutput };
      return {
        record: {
          stepId: step.id,
          stepName: step.name,
          kind: 'connector',
          connector: step.connector,
          action: step.action,
          status: 'succeeded',
          attempts,
          output: redactSecrets(finalOutput, state.usedSecrets),
        },
      };
    }

    await this.emitFailureAlert(
      state,
      step,
      attempts.length,
      lastError,
      step.continueOnError ? 'warning' : 'error',
    );

    const record: StepRunRecord = {
      stepId: step.id,
      stepName: step.name,
      kind: 'connector',
      connector: step.connector,
      action: step.action,
      status: 'failed',
      attempts,
      error: lastError,
    };

    return {
      record,
      error: step.continueOnError
        ? undefined
        : `Step "${step.id}" failed after ${attempts.length} attempt(s): ${lastError}`,
    };
  }
}

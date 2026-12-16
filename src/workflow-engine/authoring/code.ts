/**
 * Code Authoring SDK: fluent TypeScript builder that compiles to the canonical
 * SavedWorkflow format.
 */

import { normalizeWorkflow, serializeWorkflow } from '../format/canonical.ts';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  type SavedWorkflow,
  type TriggerSpec,
  type WorkflowInputSpec,
  type WorkflowSettings,
  type WorkflowStep,
} from '../format/types.ts';

export class WorkflowBuilder {
  private readonly workflow: SavedWorkflow;

  constructor(id: string, name: string) {
    this.workflow = {
      schemaVersion: '1.0',
      id,
      name,
      description: '',
      trigger: { type: 'manual' },
      inputs: [],
      steps: [],
      settings: {
        ...DEFAULT_WORKFLOW_SETTINGS,
        defaultRetry: { ...DEFAULT_WORKFLOW_SETTINGS.defaultRetry },
        alerts: { ...DEFAULT_WORKFLOW_SETTINGS.alerts, channels: [...DEFAULT_WORKFLOW_SETTINGS.alerts.channels] },
      },
    };
  }

  description(text: string): this {
    this.workflow.description = text;
    return this;
  }

  trigger(spec: TriggerSpec): this {
    this.workflow.trigger = spec;
    return this;
  }

  input(spec: WorkflowInputSpec): this {
    this.workflow.inputs.push(spec);
    return this;
  }

  step(step: WorkflowStep): this {
    this.workflow.steps.push(step);
    return this;
  }

  branch(config: {
    id: string;
    name: string;
    condition: string;
    then: WorkflowStep[];
    else?: WorkflowStep[];
    when?: string;
  }): this {
    this.workflow.steps.push({ kind: 'branch', ...config });
    return this;
  }

  loop(config: {
    id: string;
    name: string;
    items: string;
    steps: WorkflowStep[];
    maxIterations?: number;
    onItemError?: 'stop' | 'continue';
    when?: string;
  }): this {
    this.workflow.steps.push({ kind: 'loop', ...config });
    return this;
  }

  subworkflow(config: {
    id: string;
    name: string;
    workflowId: string;
    inputs: Record<string, unknown>;
    when?: string;
    continueOnError?: boolean;
  }): this {
    this.workflow.steps.push({ kind: 'subworkflow', ...config });
    return this;
  }

  settings(partial: Partial<WorkflowSettings>): this {
    this.workflow.settings = {
      ...this.workflow.settings,
      ...partial,
      defaultRetry: {
        ...this.workflow.settings.defaultRetry,
        ...(partial.defaultRetry ?? {}),
      },
      alerts: {
        ...this.workflow.settings.alerts,
        ...(partial.alerts ?? {}),
      },
    };
    return this;
  }

  build(): SavedWorkflow {
    return normalizeWorkflow(this.workflow);
  }

  serialize(): string {
    return serializeWorkflow(this.workflow);
  }
}

export function defineWorkflow(id: string, name: string): WorkflowBuilder {
  return new WorkflowBuilder(id, name);
}

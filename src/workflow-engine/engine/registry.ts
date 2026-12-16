/**
 * WorkflowRegistry: resolves saved sub-workflows by workflowId during execution.
 */

import { normalizeWorkflow, parseWorkflow } from '../format/canonical.ts';
import { assertValidWorkflow } from '../format/schema.ts';
import type { SavedWorkflow } from '../format/types.ts';

export interface WorkflowRegistry {
  get(workflowId: string): Promise<SavedWorkflow | undefined> | SavedWorkflow | undefined;
  list(): Promise<SavedWorkflow[]> | SavedWorkflow[];
}

export class InMemoryWorkflowRegistry implements WorkflowRegistry {
  private readonly workflows = new Map<string, SavedWorkflow>();

  register(workflow: SavedWorkflow): this {
    const normalized = normalizeWorkflow(workflow);
    assertValidWorkflow(normalized);
    this.workflows.set(normalized.id, normalized);
    return this;
  }

  registerText(workflowText: string): this {
    const parsed = parseWorkflow(workflowText);
    this.workflows.set(parsed.id, parsed);
    return this;
  }

  get(workflowId: string): SavedWorkflow | undefined {
    return this.workflows.get(workflowId);
  }

  list(): SavedWorkflow[] {
    return [...this.workflows.values()];
  }
}

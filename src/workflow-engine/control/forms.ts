/**
 * Declarative Forms generator and submission validator derived directly from
 * a SavedWorkflow's `inputs` specification.
 */

import type { SavedWorkflow, WorkflowInputSpec } from '../format/types.ts';

export interface FormField {
  name: string;
  label: string;
  fieldType: 'text' | 'number' | 'checkbox' | 'json';
  required: boolean;
  defaultValue?: unknown;
  description?: string;
}

export interface FormDefinition {
  workflowId: string;
  title: string;
  description: string;
  fields: FormField[];
}

export interface FormValidationResult {
  valid: boolean;
  errors: Array<{ field: string; message: string }>;
  values: Record<string, unknown>;
}

function toLabel(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, c => c.toUpperCase());
}

function mapFieldType(type: WorkflowInputSpec['type']): FormField['fieldType'] {
  if (type === 'number') return 'number';
  if (type === 'boolean') return 'checkbox';
  if (type === 'object' || type === 'array') return 'json';
  return 'text';
}

export function workflowToForm(workflow: SavedWorkflow): FormDefinition {
  return {
    workflowId: workflow.id,
    title: workflow.name,
    description: workflow.description,
    fields: workflow.inputs.map(input => ({
      name: input.name,
      label: toLabel(input.name),
      fieldType: mapFieldType(input.type),
      required: input.required,
      ...(input.defaultValue !== undefined ? { defaultValue: input.defaultValue } : {}),
      ...(input.description ? { description: input.description } : {}),
    })),
  };
}

export function validateFormSubmission(
  workflow: SavedWorkflow,
  rawPayload: Record<string, unknown>,
): FormValidationResult {
  const errors: Array<{ field: string; message: string }> = [];
  const values: Record<string, unknown> = {};

  for (const spec of workflow.inputs) {
    const incoming = rawPayload[spec.name] !== undefined ? rawPayload[spec.name] : spec.defaultValue;

    if (incoming === undefined || incoming === null || incoming === '') {
      if (spec.required) {
        errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" is required.` });
      }
      continue;
    }

    if (spec.type === 'number') {
      const n = typeof incoming === 'number' ? incoming : Number(incoming);
      if (Number.isNaN(n)) {
        errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" must be a valid number.` });
      } else {
        values[spec.name] = n;
      }
    } else if (spec.type === 'boolean') {
      if (typeof incoming === 'boolean') {
        values[spec.name] = incoming;
      } else if (incoming === 'true' || incoming === 'false') {
        values[spec.name] = incoming === 'true';
      } else {
        errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" must be true or false.` });
      }
    } else if (spec.type === 'array' || spec.type === 'object') {
      let parsed = incoming;
      if (typeof incoming === 'string') {
        try {
          parsed = JSON.parse(incoming);
        } catch {
          errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" must be valid JSON.` });
          continue;
        }
      }
      if (spec.type === 'array' && !Array.isArray(parsed)) {
        errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" must be a JSON array.` });
      } else if (spec.type === 'object' && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))) {
        errors.push({ field: spec.name, message: `"${toLabel(spec.name)}" must be a JSON object.` });
      } else {
        values[spec.name] = parsed;
      }
    } else {
      values[spec.name] = String(incoming);
    }
  }

  return { valid: errors.length === 0, errors, values };
}

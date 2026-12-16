/**
 * Visual Canvas Authoring Serializer: converts a node-and-edge canvas graph
 * (including connector, branch, loop, and subworkflow nodes with UI coordinates)
 * into the exact same canonical SavedWorkflow format produced by the Code SDK.
 */

import { normalizeWorkflow, serializeWorkflow } from '../format/canonical.ts';
import {
  DEFAULT_WORKFLOW_SETTINGS,
  type ConnectorType,
  type RetryPolicy,
  type SavedWorkflow,
  type TriggerSpec,
  type WorkflowInputSpec,
  type WorkflowSettings,
  type WorkflowStep,
} from '../format/types.ts';

export interface CanvasTriggerNode {
  id: string;
  kind: 'trigger';
  position: { x: number; y: number };
  data: TriggerSpec;
}

export interface CanvasStepNode {
  id: string;
  kind: 'step';
  position: { x: number; y: number };
  data: {
    label: string;
    connector: ConnectorType;
    action: string;
    params: Record<string, unknown>;
    when?: string;
    retry?: Partial<RetryPolicy>;
    timeoutMs?: number;
    continueOnError?: boolean;
  };
}

export interface CanvasBranchNode {
  id: string;
  kind: 'branch';
  position: { x: number; y: number };
  data: {
    label: string;
    condition: string;
    then: CanvasStepLikeNode[];
    else?: CanvasStepLikeNode[];
    when?: string;
  };
}

export interface CanvasLoopNode {
  id: string;
  kind: 'loop';
  position: { x: number; y: number };
  data: {
    label: string;
    items: string;
    steps: CanvasStepLikeNode[];
    maxIterations?: number;
    onItemError?: 'stop' | 'continue';
    when?: string;
  };
}

export interface CanvasSubworkflowNode {
  id: string;
  kind: 'subworkflow';
  position: { x: number; y: number };
  data: {
    label: string;
    workflowId: string;
    inputs: Record<string, unknown>;
    when?: string;
    continueOnError?: boolean;
  };
}

export type CanvasStepLikeNode =
  | CanvasStepNode
  | CanvasBranchNode
  | CanvasLoopNode
  | CanvasSubworkflowNode;

export type CanvasNode = CanvasTriggerNode | CanvasStepLikeNode;

export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
}

export interface CanvasGraph {
  workflowId: string;
  workflowName: string;
  description?: string;
  inputs?: WorkflowInputSpec[];
  settings?: Partial<WorkflowSettings>;
  /** Visual-only UI viewport state; intentionally stripped from the saved workflow file. */
  viewport?: { x: number; y: number; zoom: number };
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

function convertNodeToStep(node: CanvasStepLikeNode): WorkflowStep {
  if (node.kind === 'branch') {
    return {
      kind: 'branch',
      id: node.id,
      name: node.data.label,
      condition: node.data.condition,
      then: node.data.then.map(convertNodeToStep),
      ...(node.data.else && node.data.else.length > 0 ? { else: node.data.else.map(convertNodeToStep) } : {}),
      ...(node.data.when ? { when: node.data.when } : {}),
    };
  }
  if (node.kind === 'loop') {
    return {
      kind: 'loop',
      id: node.id,
      name: node.data.label,
      items: node.data.items,
      steps: node.data.steps.map(convertNodeToStep),
      ...(node.data.maxIterations !== undefined ? { maxIterations: node.data.maxIterations } : {}),
      ...(node.data.onItemError ? { onItemError: node.data.onItemError } : {}),
      ...(node.data.when ? { when: node.data.when } : {}),
    };
  }
  if (node.kind === 'subworkflow') {
    return {
      kind: 'subworkflow',
      id: node.id,
      name: node.data.label,
      workflowId: node.data.workflowId,
      inputs: node.data.inputs,
      ...(node.data.when ? { when: node.data.when } : {}),
      ...(node.data.continueOnError ? { continueOnError: true } : {}),
    };
  }
  return {
    id: node.id,
    name: node.data.label,
    connector: node.data.connector,
    action: node.data.action,
    params: node.data.params,
    ...(node.data.when ? { when: node.data.when } : {}),
    retry: node.data.retry,
    timeoutMs: node.data.timeoutMs,
    continueOnError: node.data.continueOnError,
  };
}

function orderCanvasSteps(graph: CanvasGraph): { trigger: TriggerSpec; orderedSteps: CanvasStepLikeNode[] } {
  const triggerNodes = graph.nodes.filter((n): n is CanvasTriggerNode => n.kind === 'trigger');
  if (triggerNodes.length !== 1) {
    throw new Error(`Canvas graph must have exactly 1 trigger node, found ${triggerNodes.length}.`);
  }
  const triggerNode = triggerNodes[0];

  const stepById = new Map<string, CanvasStepLikeNode>();
  for (const node of graph.nodes) {
    if (node.kind !== 'trigger') {
      if (stepById.has(node.id)) {
        throw new Error(`Duplicate canvas step node id "${node.id}".`);
      }
      stepById.set(node.id, node);
    }
  }

  const outgoing = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of stepById.keys()) {
    inDegree.set(id, 0);
  }

  for (const edge of graph.edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
    if (stepById.has(edge.target)) {
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  const visited = new Set<string>([triggerNode.id]);
  for (const next of (outgoing.get(triggerNode.id) ?? []).sort()) {
    if (stepById.has(next)) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }

  const orderedSteps: CanvasStepLikeNode[] = [];
  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    const node = stepById.get(currentId);
    if (node) orderedSteps.push(node);

    for (const next of (outgoing.get(currentId) ?? []).sort()) {
      if (stepById.has(next)) {
        const deg = (inDegree.get(next) ?? 1) - 1;
        inDegree.set(next, deg);
        if (deg === 0) queue.push(next);
      }
    }
  }

  if (orderedSteps.length !== stepById.size) {
    throw new Error('Canvas graph contains a cycle or disconnected step nodes.');
  }

  return { trigger: triggerNode.data, orderedSteps };
}

export function canvasToWorkflow(graph: CanvasGraph): SavedWorkflow {
  const { trigger, orderedSteps } = orderCanvasSteps(graph);

  const settings: WorkflowSettings = {
    ...DEFAULT_WORKFLOW_SETTINGS,
    ...(graph.settings ?? {}),
    defaultRetry: {
      ...DEFAULT_WORKFLOW_SETTINGS.defaultRetry,
      ...(graph.settings?.defaultRetry ?? {}),
    },
    alerts: {
      ...DEFAULT_WORKFLOW_SETTINGS.alerts,
      ...(graph.settings?.alerts ?? {}),
    },
  };

  return normalizeWorkflow({
    schemaVersion: '1.0',
    id: graph.workflowId,
    name: graph.workflowName,
    description: graph.description ?? '',
    trigger,
    inputs: graph.inputs ?? [],
    steps: orderedSteps.map(convertNodeToStep),
    settings,
  });
}

export function serializeCanvasWorkflow(graph: CanvasGraph): string {
  return serializeWorkflow(canvasToWorkflow(graph));
}

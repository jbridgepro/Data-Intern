/**
 * File: src/features/automations/runtime.ts
 *
 * Running automations: with the person's OK for risky steps, on their schedules (once a minute,
 * while the app is open), and creating them from a description with the configured AI.
 *
 * Steps run through the assistant's `executeTool`, which checks a tool is allowed but leaves
 * confirming to its caller. Here a step whose tool needs confirmation asks the person when they
 * started the run, and is refused when a schedule started it: nobody is there to ask.
 */

import { ask } from '@tauri-apps/plugin-dialog';
import { readDir, stat } from '@tauri-apps/plugin-fs';
import type { AISettings, Workflow, WorkflowExecution, WorkflowStep } from '../ai-assistant/types';
import { TOOLS } from '../ai-assistant/utils/toolDefinitions';
import { executeTool } from '../ai-assistant/utils/toolExecutors';
import { toolPermissionManager } from '../ai-assistant/utils/toolPermissions';
import { workflowManager } from '../ai-assistant/utils/workflowManager';
import { completeWithAI } from '../ai-assistant/utils/aiService';
import { loadSavedAISettings } from '../ai-assistant/hooks/useAIFileAssistant';
import { isDue, parseModelJSON, type AutomationProblem } from './engine';

/** How often schedules are looked at. */
const TICK_MS = 60_000;
/** Entries looked at when checking a watched folder for changes. */
const MAX_WATCHED = 2_000;
/** Tools a step may not use: they would run or make automations from inside one. */
const NOT_IN_STEPS = new Set(['run_workflow', 'create_workflow', 'list_workflows']);

/** The tools a step can call (what the AI creator is told, and what the step picker lists). */
export function stepTools() {
  return TOOLS.filter(t => !NOT_IN_STEPS.has(t.name));
}

function needsOk(toolName: string, botGrants?: Record<string, 'allow' | 'ask' | 'deny'>): boolean {
  const grant = botGrants?.[toolName];
  if (grant === 'allow') return false;
  if (grant === 'ask' || grant === 'deny') return true;
  const settings = loadSavedAISettings();
  if (settings.toolPermissions) toolPermissionManager.updateSettings(settings.toolPermissions);
  return toolPermissionManager.checkPermission(toolName).requiresConfirmation;
}

/**
 * Run an automation now. `byPerson`: someone pressed Run (risky steps ask them); otherwise a
 * schedule started it (risky steps are refused unless the Bot's toolGrants explicitly allow them).
 */
export async function runAutomation(
  w: Workflow,
  parameters: Record<string, any>,
  byPerson: boolean,
  botGrants?: Record<string, 'allow' | 'ask' | 'deny'>,
): Promise<WorkflowExecution> {
  await workflowManager.initialize();
  const settings = loadSavedAISettings();
  const folder = parameters.targetPath ?? parameters.trigger?.folder ?? '';
  const context = { currentDirectory: typeof folder === 'string' ? folder : '', settings };
  const toolExecutor = async (toolName: string, args: Record<string, any>) => {
    if (NOT_IN_STEPS.has(toolName)) throw new Error(`${toolName} can't be a step of an automation.`);
    const result = await executeTool(toolName, args, context);
    if (!result.success) throw new Error(result.error || `${toolName} failed`);
    return result;
  };
  const confirmStep = async (step: WorkflowStep, args: Record<string, any>) => {
    if (botGrants?.[step.toolName] === 'deny') {
      throw new Error(`"${step.name}" is denied by the Bot's tool policy.`);
    }
    if (!needsOk(step.toolName, botGrants)) return true;
    if (!byPerson) {
      throw new Error(`"${step.name}" needs your OK (${toolPermissionManager.getToolDisplayName(step.toolName)}), so a scheduled run can't do it. Run it by hand, or allow the tool without confirmation in AI settings.`);
    }
    return ask(`“${w.name}” wants to run “${step.name}” with:\n\n${JSON.stringify(args, null, 2).slice(0, 1200)}\n\nAllow it?`, {
      title: 'Allow this step?',
      kind: 'warning',
      okLabel: 'Allow',
      cancelLabel: 'Stop the run',
    });
  };
  return workflowManager.executeWorkflow(w.id, parameters, toolExecutor, { triggeredBy: byPerson ? 'user' : 'schedule', confirmStep });
}

/** The newest change in a folder: the folder itself and the entries directly in it (bounded). */
async function folderChanged(path: string): Promise<number | undefined> {
  try {
    let newest = (await stat(path)).mtime?.getTime() ?? 0;
    const entries = (await readDir(path)).slice(0, MAX_WATCHED);
    for (const e of entries) {
      const m = (await stat(`${path.replace(/[\\/]$/, '')}/${e.name}`)).mtime?.getTime();
      if (m && m > newest) newest = m;
    }
    return newest;
  } catch {
    return undefined; // gone or unreadable: nothing to react to
  }
}

/** Default values of an automation's inputs, plus what started it. */
function defaults(w: Workflow, trigger: Record<string, any>): Record<string, any> {
  const p: Record<string, any> = { trigger };
  for (const param of w.parameters) if (param.defaultValue !== undefined) p[param.name] = param.defaultValue;
  return p;
}

let ticking = false;

/** Start each enabled automation whose schedule is due. One run at a time, like the assistant. */
export async function runDueAutomations(now = new Date()): Promise<void> {
  if (ticking || workflowManager.getCurrentExecution()) return;
  ticking = true;
  try {
    await workflowManager.initialize();
    for (const w of workflowManager.getAllWorkflows()) {
      const s = w.schedule;
      if (!w.isEnabled || !s) continue;
      const changed = s.type === 'folder' && s.value ? await folderChanged(s.value) : undefined;
      if (!isDue(s, now, s.lastRun, w.createdAt, changed)) continue;
      // Recorded before it runs, so a slow run isn't started again on the next tick.
      workflowManager.updateWorkflow(w.id, { schedule: { ...s, lastRun: now.getTime() } });
      const trigger = { kind: s.type, at: now.toISOString(), ...(s.type === 'folder' ? { folder: s.value } : {}) };
      try {
        await runAutomation(w, defaults(w, trigger), false);
      } catch (e) {
        console.warn(`[automations] ${w.name} couldn't run:`, e);
      }
    }
  } finally {
    ticking = false;
  }
}

/** Look at schedules every minute while the app is open; returns a stop function. */
export function startAutomationScheduler(): () => void {
  const tick = () => void runDueAutomations();
  const first = setTimeout(tick, 5_000);
  const every = setInterval(tick, TICK_MS);
  return () => {
    clearTimeout(first);
    clearInterval(every);
  };
}

// ---------------------------------------------------------------------------------------------
// Creating one from a description

function catalog(): string {
  return stepTools()
    .map(t => {
      const props = Object.entries(t.input_schema.properties ?? {})
        .map(([k, v]: [string, any]) => `${k}${t.input_schema.required?.includes(k) ? '*' : ''}: ${v.type ?? 'any'}${v.enum ? ` (${v.enum.join('|')})` : ''}`)
        .join(', ');
      return `- ${t.name}(${props}) — ${t.description.slice(0, 180)}`;
    })
    .join('\n');
}

const SYSTEM = `You turn a description of a repetitive file task into an automation for a desktop file tool.
Answer with ONE JSON object and nothing else:
{
  "name": "short name",
  "description": "one sentence",
  "schedule": null | {"type":"interval","value":"<minutes>"} | {"type":"daily","value":"HH:MM"} | {"type":"weekly","value":"mon HH:MM"} | {"type":"folder","value":"<folder to watch>"},
  "parameters": [{"name":"targetPath","label":"Folder","type":"directory","required":true,"defaultValue":"<path if the user gave one>","description":"..."}],
  "steps": [{"id":"scan","name":"What this step does","toolName":"<a tool from the list>","config":{"<arg>":"<value or {{reference}}>"},"condition":"optional: name op value","continueOnError":false}]
}
Rules:
- Use ONLY tools from the list, with their argument names (* = required).
- Pass values with references: {{<parameter name>}} for an input, {{steps.<step id>.data.<field>}} for an earlier step's result, {{trigger.folder}} for the watched folder, {{timestamp}} for now.
- Make every folder or file the user didn't name an input (parameter). A scheduled automation must give each required input a defaultValue.
- Conditions: "<reference path without braces> <==|!=|>|<|>=|<=|contains> <value>", e.g. "steps.scan.data.totalFiles > 0".
- Prefer the fewest steps that do the job. Don't delete anything the user didn't ask to delete.`;

/** A draft from the AI, checked; `problems` lists what still needs fixing by hand. */
export interface Draft {
  workflow: Partial<Workflow>;
  problems: AutomationProblem[];
}

function normalize(raw: any): Partial<Workflow> {
  const steps = Array.isArray(raw?.steps) ? raw.steps : [];
  return {
    name: String(raw?.name ?? 'New automation'),
    description: String(raw?.description ?? ''),
    category: 'custom',
    tags: ['automation'],
    schedule: raw?.schedule && typeof raw.schedule === 'object' ? { type: raw.schedule.type, value: String(raw.schedule.value ?? '') } : undefined,
    parameters: Array.isArray(raw?.parameters) ? raw.parameters.map((p: any) => ({ type: 'string', label: p?.name, ...p })) : [],
    steps: steps.map((s: any, i: number) => ({
      id: String(s?.id || `step${i + 1}`),
      name: String(s?.name || s?.toolName || `Step ${i + 1}`),
      type: s?.toolName,
      toolName: String(s?.toolName ?? ''),
      config: s?.config && typeof s.config === 'object' ? s.config : {},
      condition: s?.condition || undefined,
      continueOnError: Boolean(s?.continueOnError),
      enabled: true,
      order: i,
    })),
  };
}

function problemsOf(w: Partial<Workflow>): AutomationProblem[] {
  return workflowManager.validateWorkflow(w).errors.map(e => ({ stepId: e.stepId, message: e.message }));
}

/**
 * Ask the AI for an automation that does `wish` (or changes `current` as `wish` says). It's checked
 * against the real tools; if anything is wrong the AI gets one chance to fix it. Not saved.
 */
export async function draftAutomation(wish: string, current?: Partial<Workflow>, settings: AISettings = loadSavedAISettings()): Promise<Draft> {
  await workflowManager.initialize();
  const tools = `Tools:\n${catalog()}`;
  const ask1 = current
    ? `${tools}\n\nHere is the automation now:\n${JSON.stringify(current, null, 2)}\n\nChange it like this: ${wish}`
    : `${tools}\n\nAutomate this: ${wish}`;
  let workflow = normalize(parseModelJSON(await completeWithAI(SYSTEM, ask1, settings)));
  let problems = problemsOf(workflow);
  if (problems.length > 0) {
    const fix = `${tools}\n\nYour automation:\n${JSON.stringify(workflow, null, 2)}\n\nIt has these problems:\n${problems.map(p => `- ${p.stepId ? `${p.stepId}: ` : ''}${p.message}`).join('\n')}\n\nAnswer with the corrected JSON only.`;
    try {
      const second = normalize(parseModelJSON(await completeWithAI(SYSTEM, fix, settings)));
      const left = problemsOf(second);
      if (left.length < problems.length) [workflow, problems] = [second, left];
    } catch {
      // Keep the first draft and its problems: the person can fix them in the editor.
    }
  }
  return { workflow, problems };
}

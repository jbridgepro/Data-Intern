/**
 * File: src/features/automations/engine.ts
 *
 * The pure parts of automations: filling in `{{references}}`, conditions, when a trigger is due,
 * checking an automation before it's saved, and reading an AI's JSON answer. No Tauri, DOM or
 * storage here, so `npm run check:automations` can test it with plain Node.
 *
 * An automation is a Workflow (see ../ai-assistant/types.ts) with a `schedule`: its steps call
 * the AI assistant's tools by name, in order.
 */

import type { Workflow, WorkflowSchedule, WorkflowStep } from '../ai-assistant/types.ts';

/** A problem that stops an automation being saved or run, tied to a step when it's in one. */
export interface AutomationProblem {
  stepId?: string;
  message: string;
}

// ---------------------------------------------------------------------------------------------
// References: `{{name}}`, `{{steps.<id>.data.count}}`, `{{timestamp}}`

const REF = /\{\{\s*([\w.-]+)\s*\}\}/g;
const WHOLE_REF = /^\{\{\s*([\w.-]+)\s*\}\}$/;

/** The value at a dotted path (`steps.scan.data.files.0`) in `scope`, or undefined. */
export function lookup(scope: Record<string, any>, path: string): any {
  let v: any = scope;
  for (const part of path.split('.')) {
    if (v === null || v === undefined || typeof v !== 'object') return undefined;
    v = Array.isArray(v) ? v[Number(part)] : v[part];
  }
  return v;
}

function valueOf(scope: Record<string, any>, path: string): any {
  if (path === 'timestamp') return new Date().toISOString().replace(/[:.]/g, '-');
  return lookup(scope, path);
}

/**
 * `value` with every reference filled in from `scope`. A string that is nothing but one reference
 * keeps the referenced value's type (a list stays a list); references inside text become text. A
 * reference with no value is an error: passing the literal `{{name}}` on to a tool (a delete, say)
 * would act on the wrong thing.
 */
export function resolveRefs(value: any, scope: Record<string, any>): any {
  if (typeof value === 'string') {
    const whole = value.match(WHOLE_REF);
    if (whole) {
      const v = valueOf(scope, whole[1]);
      if (v === undefined) throw new Error(`{{${whole[1]}}} has no value here`);
      return v;
    }
    return value.replace(REF, (_m, path: string) => {
      const v = valueOf(scope, path);
      if (v === undefined) throw new Error(`{{${path}}} has no value here`);
      return typeof v === 'string' ? v : JSON.stringify(v);
    });
  }
  if (Array.isArray(value)) return value.map(v => resolveRefs(v, scope));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveRefs(v, scope)]));
  }
  return value;
}

/** Every reference path in a value (`steps.scan.data`), as written. */
export function refsIn(value: any, out: string[] = []): string[] {
  if (typeof value === 'string') {
    for (const m of value.matchAll(REF)) out.push(m[1]);
  } else if (Array.isArray(value)) {
    value.forEach(v => refsIn(v, out));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach(v => refsIn(v, out));
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Conditions: `left op right`, e.g. `steps.scan.data.totalFiles > 100` or `mode == "fast"`

const CONDITION = /^\s*([\w.-]+)\s*(==|!=|>=|<=|>|<|contains)\s*(.+?)\s*$/;

/**
 * Whether a step's condition holds. A condition that can't be read is an error, never a quiet
 * "yes": a step behind an unreadable condition must not run.
 */
export function evalCondition(condition: string, scope: Record<string, any>): boolean {
  const m = condition.match(CONDITION);
  if (!m) throw new Error(`The condition "${condition}" can't be read. Write it as: name == value (or !=, >, <, >=, <=, contains).`);
  const [, path, op, raw] = m;
  const left = valueOf(scope, path);
  const right = raw.replace(/^["']|["']$/g, '');
  const text = (v: any) => (typeof v === 'string' ? v : JSON.stringify(v ?? null));
  switch (op) {
    case '==': return text(left) === right;
    case '!=': return text(left) !== right;
    case 'contains': return Array.isArray(left) ? left.some(x => text(x) === right) : text(left).includes(right);
    default: {
      const [a, b] = [Number(left), Number(right)];
      if (Number.isNaN(a) || Number.isNaN(b)) throw new Error(`"${condition}" compares ${text(left)} and ${right}, which aren't both numbers.`);
      return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Triggers

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function atTime(day: Date, hhmm: string): Date | null {
  const m = hhmm.match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  const d = new Date(day);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d;
}

/** One line for people: what starts it. */
export function describeSchedule(s?: WorkflowSchedule): string {
  if (!s) return 'When you run it';
  switch (s.type) {
    case 'interval': return Number(s.value) === 1 ? 'Every minute' : `Every ${s.value} minutes`;
    case 'daily': return `Every day at ${s.value}`;
    case 'weekly': {
      const [day, time] = (s.value || '').split(' ');
      return `Every ${day ? day[0].toUpperCase() + day.slice(1) : '?'} at ${time ?? '?'}`;
    }
    case 'folder': return `When ${s.value} changes`;
    case 'once': return `Once, at ${s.value ? new Date(s.value).toLocaleString() : '?'}`;
    default: return `${s.type} ${s.value ?? ''}`.trim();
  }
}

/** What's wrong with a schedule, or null when it's usable. */
export function scheduleProblem(s: WorkflowSchedule): string | null {
  switch (s.type) {
    case 'interval': {
      const n = Number(s.value);
      return Number.isInteger(n) && n >= 1 ? null : 'Run it every 1 minute or more.';
    }
    case 'daily': return atTime(new Date(), s.value || '') ? null : 'Write the time as HH:MM, like 09:30.';
    case 'weekly': {
      const [day, time] = (s.value || '').split(' ');
      return DAYS.includes(day) && atTime(new Date(), time || '') ? null : 'Pick a day and a time (HH:MM).';
    }
    case 'folder': return s.value?.trim() ? null : 'Pick the folder to watch.';
    case 'once': return s.value && !Number.isNaN(Date.parse(s.value)) ? null : 'Pick the date and time to run it.';
    default: return `"${s.type}" schedules aren't supported yet: use every N minutes, daily, weekly, once, or a folder.`;
  }
}

/**
 * Whether a schedule is due at `now`. `lastRun` is when it last started; when it never ran,
 * `baseline` (when it was saved) stands in, so a new automation waits for its next time instead of
 * catching up on one that came before it existed. `folderChanged` is the newest change seen in a
 * watched folder.
 */
export function isDue(s: WorkflowSchedule, now: Date, lastRun: number | undefined, baseline: number, folderChanged?: number): boolean {
  if (scheduleProblem(s)) return false;
  const t = now.getTime();
  const since = lastRun ?? baseline;
  switch (s.type) {
    case 'interval': return t - since >= Number(s.value) * 60_000;
    case 'daily': {
      const today = atTime(now, s.value!)!.getTime();
      return t >= today && since < today;
    }
    case 'weekly': {
      const [day, time] = s.value!.split(' ');
      const back = (now.getDay() - DAYS.indexOf(day) + 7) % 7;
      const d = new Date(now);
      d.setDate(d.getDate() - back);
      let at = atTime(d, time)!.getTime();
      if (at > t) at -= 7 * 86_400_000; // today, but later: last week's
      return since < at;
    }
    case 'once': {
      const at = Date.parse(s.value!);
      return t >= at && since < at;
    }
    case 'folder': return folderChanged !== undefined && folderChanged > since;
    default: return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Checking

/**
 * Everything that stops `w` being saved: names, steps whose tools don't exist, references to
 * steps that haven't run yet, unreadable conditions and schedules, and (for scheduled ones)
 * required inputs with no default, since nobody is there to type them.
 */
export function checkAutomation(w: Partial<Workflow>, tools: Set<string>): AutomationProblem[] {
  const out: AutomationProblem[] = [];
  if (!w.name?.trim()) out.push({ message: 'Give it a name.' });
  const steps = w.steps ?? [];
  if (steps.length === 0) out.push({ message: 'Add at least one step.' });
  const params = new Set((w.parameters ?? []).map(p => p.name));
  if (w.schedule) {
    const p = scheduleProblem(w.schedule);
    if (p) out.push({ message: p });
    for (const param of w.parameters ?? []) {
      if (param.required && (param.defaultValue === undefined || param.defaultValue === '')) {
        out.push({ message: `"${param.label || param.name}" needs a default value: a scheduled run has nobody to ask.` });
      }
    }
  }
  const seen = new Set<string>();
  steps.forEach((step: WorkflowStep, i) => {
    const where = { stepId: step.id };
    if (!step.id) out.push({ message: `Step ${i + 1} has no id.` });
    else if (seen.has(step.id)) out.push({ ...where, message: `Two steps are called ${step.id}.` });
    if (!step.toolName) out.push({ ...where, message: `Step ${i + 1}: pick a tool.` });
    else if (!tools.has(step.toolName)) out.push({ ...where, message: `Step ${i + 1}: there's no tool called ${step.toolName}.` });
    const refs = refsIn(step.config ?? {});
    if (step.condition) {
      const m = step.condition.match(CONDITION);
      if (!m) out.push({ ...where, message: `Step ${i + 1}: the condition can't be read (write: name == value).` });
      else refs.push(m[1]);
    }
    for (const r of refs) {
      const [root, id] = r.split('.');
      const ok = root === 'steps' ? seen.has(id) : root === 'timestamp' || root === 'trigger' || params.has(root);
      if (!ok) {
        out.push({
          ...where,
          message: root === 'steps'
            ? `Step ${i + 1}: {{${r}}} points at a step that hasn't run yet (use one above this step).`
            : `Step ${i + 1}: {{${r}}} isn't an input of this automation (add it under Inputs).`,
        });
      }
    }
    if (step.id) seen.add(step.id);
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// The AI's answer

/** The JSON object in a model's answer, without code fences or talk around it. */
export function parseModelJSON(text: string): any {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The AI answered without an automation in it.');
  return JSON.parse(body.slice(start, end + 1));
}

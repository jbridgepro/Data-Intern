/**
 * File: src/features/automations/Automations.tsx
 *
 * Front-end: the Automations page. Describe a job and the AI drafts it (checked against the real
 * tools), or build one by hand: what starts it, its inputs, and its steps, each a tool with its
 * settings. Run it now, or let its schedule run it while the app is open; each run's steps are
 * kept under History. Automations are stored as workflows (workflowManager), so the assistant's
 * list_workflows and run_workflow see them too.
 */

import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { ask, open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowDown, ArrowUp, Check, CircleAlert, FolderOpen, History, Loader2, Play, Plus, RotateCcw, Sparkles, Trash2, Workflow as WorkflowIcon, X, Zap,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import type { Workflow, WorkflowExecution, WorkflowParameter, WorkflowSchedule, WorkflowStep } from '../ai-assistant/types';
import { workflowManager } from '../ai-assistant/utils/workflowManager';
import { DAYS, describeSchedule, type AutomationProblem } from './engine';
import { draftAutomation, runAutomation, stepTools } from './runtime';

type Editing = Partial<Workflow> & { steps: WorkflowStep[]; parameters: WorkflowParameter[] };

const blank = (): Editing => ({ name: 'New automation', description: '', steps: [], parameters: [], category: 'custom', tags: ['automation'], isEnabled: true });

const fieldClass = 'h-8 rounded-md border border-input bg-background px-2 text-sm';

function newId(steps: WorkflowStep[], base: string): string {
  const ids = new Set(steps.map(s => s.id));
  const stem = base.replace(/[^a-z0-9]+/gi, '_').toLowerCase().slice(0, 20) || 'step';
  for (let n = 1; ; n++) if (!ids.has(`${stem}${n}`)) return `${stem}${n}`;
}

const statusText: Record<string, string> = { completed: 'Worked', failed: 'Failed', running: 'Running', cancelled: 'Stopped', success: 'Worked', skipped: 'Skipped', pending: 'Waiting', 'not-reached': 'Not reached' };

function StatusBadge({ status }: { status: string }) {
  const tone = status === 'completed' || status === 'success' ? 'default' : status === 'failed' ? 'destructive' : 'secondary';
  const Icon = status === 'completed' || status === 'success' ? Check : status === 'failed' ? CircleAlert : status === 'running' ? Loader2 : X;
  return (
    <Badge variant={tone as any} className="gap-1">
      <Icon className={`h-3 w-3 ${status === 'running' ? 'animate-spin' : ''}`} aria-hidden />
      {statusText[status] ?? status}
    </Badge>
  );
}

export function Automations() {
  const [list, setList] = useState<Workflow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Editing | null>(null);
  const [fromAI, setFromAI] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [problems, setProblems] = useState<AutomationProblem[]>([]);
  const [wish, setWish] = useState('');
  const [refine, setRefine] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'steps' | 'history'>('steps');
  const [runs, setRuns] = useState<WorkflowExecution[]>([]);
  const [picking, setPicking] = useState<number | null>(null);
  const [undo, setUndo] = useState<{ index: number; step: WorkflowStep } | null>(null);

  // Automations are the saved workflows tagged as such, plus any with a schedule.
  useEffect(() => {
    const refresh = (all: Workflow[]) => setList(all.filter(w => w.tags?.includes('automation') || w.schedule));
    void workflowManager.initialize().then(() => refresh(workflowManager.getAllWorkflows()));
    return workflowManager.addWorkflowListener(refresh);
  }, []);

  useEffect(() => {
    const read = () => setRuns(selectedId ? workflowManager.getWorkflowExecutions(selectedId, 20) : []);
    read();
    return workflowManager.addExecutionListener(read);
  }, [selectedId]);

  const edit = (change: (d: Editing) => Editing) => {
    setDraft(d => (d ? change(d) : d));
    setDirty(true);
  };

  const select = (w: Workflow) => {
    setSelectedId(w.id);
    setDraft(structuredClone({ ...w }) as Editing);
    setFromAI(false);
    setDirty(false);
    setProblems([]);
    setUndo(null);
    setError(null);
  };

  const createWithAI = async (text: string, current?: Editing) => {
    setBusy(current ? 'Changing it…' : 'Drafting your automation…');
    setError(null);
    try {
      const d = await draftAutomation(text, current);
      setDraft({ ...blank(), ...d.workflow, steps: d.workflow.steps ?? [], parameters: d.workflow.parameters ?? [] });
      setProblems(d.problems);
      setFromAI(true);
      setDirty(true);
      setTab('steps');
      if (!current) setSelectedId(null);
      setRefine('');
    } catch (e: any) {
      setError(`The AI couldn't draft it: ${e?.message ?? e}`);
    } finally {
      setBusy(null);
    }
  };

  const save = () => {
    if (!draft) return;
    const v = workflowManager.validateWorkflow(draft);
    setProblems(v.errors.map(e => ({ stepId: e.stepId, message: e.message })));
    if (!v.valid) return;
    const steps = draft.steps.map((s, i) => ({ ...s, order: i }));
    // A changed schedule counts from now (no catching up on times before it was set); an unchanged
    // one keeps what the scheduler last recorded, which may be newer than this page's copy.
    const old = selectedId ? workflowManager.getWorkflow(selectedId)?.schedule : undefined;
    const changed = draft.schedule && (draft.schedule.type !== old?.type || draft.schedule.value !== old?.value);
    const schedule = !draft.schedule ? undefined : changed ? { ...draft.schedule, lastRun: Date.now() } : old;
    const data = { ...draft, steps, schedule, tags: Array.from(new Set([...(draft.tags ?? []), 'automation'])) };
    const saved = selectedId ? workflowManager.updateWorkflow(selectedId, data) : workflowManager.createWorkflow(data);
    if (saved) {
      setSelectedId(saved.id);
      setDraft(structuredClone(saved) as Editing);
    }
    setDirty(false);
    setFromAI(false);
  };

  const discard = () => {
    const saved = selectedId ? workflowManager.getWorkflow(selectedId) : undefined;
    if (saved) select(saved);
    else setDraft(null);
    setFromAI(false);
    setProblems([]);
  };

  const remove = async () => {
    if (!selectedId || !draft) return;
    const sure = await ask(`Delete “${draft.name}” and its run history? This can't be undone.`, { title: 'Delete automation', kind: 'warning', okLabel: 'Delete', cancelLabel: 'Keep it' });
    if (!sure) return;
    workflowManager.deleteWorkflow(selectedId);
    setSelectedId(null);
    setDraft(null);
  };

  const runNow = async () => {
    const w = selectedId ? workflowManager.getWorkflow(selectedId) : undefined;
    if (!w || dirty) return;
    const params: Record<string, any> = { trigger: { kind: 'manual', at: new Date().toISOString() } };
    for (const p of w.parameters) if (p.defaultValue !== undefined && p.defaultValue !== '') params[p.name] = p.defaultValue;
    const missing = w.parameters.filter(p => p.required && params[p.name] === undefined);
    if (missing.length) {
      setError(`Fill in ${missing.map(p => `“${p.label || p.name}”`).join(', ')} under Inputs first.`);
      return;
    }
    setError(null);
    setTab('history');
    setBusy('Running…');
    try {
      await runAutomation(w, params, true);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  const steps = draft?.steps ?? [];
  const stepProblem = (id: string) => problems.find(p => p.stepId === id)?.message;

  const moveStep = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= steps.length) return;
    edit(d => {
      const s = [...d.steps];
      [s[i], s[j]] = [s[j], s[i]];
      return { ...d, steps: s };
    });
    requestAnimationFrame(() => document.getElementById(`step-card-${j}`)?.focus());
  };

  const removeStep = (i: number) => {
    setUndo({ index: i, step: steps[i] });
    edit(d => ({ ...d, steps: d.steps.filter((_, k) => k !== i) }));
  };

  const cardKeys = (i: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.altKey && e.key === 'ArrowUp') { e.preventDefault(); moveStep(i, -1); }
    else if (e.altKey && e.key === 'ArrowDown') { e.preventDefault(); moveStep(i, 1); }
    else if (e.key === 'Delete') { e.preventDefault(); removeStep(i); }
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        title="Automations"
        subtitle="Jobs that run by themselves: something starts them, then each step runs a tool"
        icon={WorkflowIcon}
        toolId="automations"
        info={{
          overview: 'An automation is a list of steps that each run one of the assistant’s tools, started by hand, on a schedule, or when a folder changes. Describe one and the AI drafts it for you to check, or build it step by step.',
          steps: [
            'Describe what you want, or press New automation.',
            'Check what starts it, its inputs, and each step’s settings. Use “Insert value” to pass one step’s result to the next.',
            'Save, then press Run now to try it. Each run’s steps show under History.',
            'Steps that change or delete files ask you first. A scheduled run can’t ask, so it stops at such a step instead.',
          ],
          examples: ['Every Friday at 17:00, back up my Documents/Work folder', 'When Downloads changes, sort new files into folders by type'],
        }}
      />
      <div className="flex-1 overflow-auto p-4 space-y-4">
        {/* Create with AI */}
        <Card>
          <CardContent className="pt-4 space-y-2">
            <label htmlFor="automation-wish" className="text-sm font-medium">Describe an automation</label>
            <div className="flex gap-2">
              <Textarea
                id="automation-wish"
                value={wish}
                onChange={e => setWish(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && wish.trim()) void createWithAI(wish.trim()); }}
                placeholder="e.g. Every morning at 8, find duplicate files in ~/Pictures and tell me how many there are"
                rows={2}
                className="flex-1"
              />
              <Button onClick={() => void createWithAI(wish.trim())} disabled={!wish.trim() || !!busy} className="self-end">
                {busy && !refine ? <Loader2 className="animate-spin" aria-hidden /> : <Sparkles aria-hidden />}
                Create with AI
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">The AI drafts it with the app’s own tools; nothing is saved or run until you press Save.</p>
          </CardContent>
        </Card>

        {(busy || error) && (
          <div role="status" aria-live="polite" className={`text-sm ${error ? 'text-destructive' : 'text-muted-foreground'}`}>
            {error ?? busy}
          </div>
        )}

        <div className="flex gap-4 min-h-0">
          {/* The list */}
          <div className="w-64 shrink-0 space-y-2">
            <Button variant="outline" className="w-full" onClick={() => { setSelectedId(null); setDraft(blank()); setDirty(true); setFromAI(false); setProblems([]); setTab('steps'); }}>
              <Plus aria-hidden /> New automation
            </Button>
            {list.length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
            <ul className="space-y-2" aria-label="Automations">
              {list.map(w => {
                const last = workflowManager.getWorkflowExecutions(w.id, 1)[0];
                return (
                  <li key={w.id}>
                    <button
                      onClick={() => select(w)}
                      aria-current={selectedId === w.id}
                      className={`w-full rounded-md border p-2 text-left text-sm hover:bg-accent ${selectedId === w.id ? 'border-primary bg-accent' : 'border-border'}`}
                    >
                      <div className="font-medium">{w.name}{!w.isEnabled && <span className="text-muted-foreground"> (off)</span>}</div>
                      <div className="text-xs text-muted-foreground">{describeSchedule(w.schedule)}</div>
                      {last && <div className="mt-1"><StatusBadge status={last.status} /></div>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* The editor */}
          <div className="flex-1 min-w-0 space-y-3">
            {!draft ? (
              <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                Pick an automation, describe one above, or press New automation.
              </div>
            ) : (
              <>
                {fromAI && (
                  <div className="rounded-md border border-primary/50 bg-primary/5 p-3 text-sm space-y-2">
                    <div className="font-medium flex items-center gap-2"><Sparkles className="h-4 w-4" aria-hidden /> Draft from the AI: check it, then keep it, change it, or throw it away.</div>
                    <div className="flex gap-2">
                      <Input value={refine} onChange={e => setRefine(e.target.value)} aria-label="What to change" placeholder="What should change? e.g. run it on weekdays only" className="h-8" />
                      <Button size="sm" variant="secondary" disabled={!refine.trim() || !!busy} onClick={() => void createWithAI(refine.trim(), draft)}>Change it</Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Input value={draft.name ?? ''} onChange={e => edit(d => ({ ...d, name: e.target.value }))} aria-label="Name" className="h-9 max-w-sm text-base font-medium" />
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={draft.isEnabled ?? true} onCheckedChange={v => edit(d => ({ ...d, isEnabled: v }))} aria-label="On" />
                    On
                  </label>
                  <div className="ml-auto flex gap-2">
                    <Button size="sm" onClick={save} disabled={!dirty}><Check aria-hidden />{fromAI ? 'Keep it' : dirty ? 'Save' : 'Saved'}</Button>
                    {(fromAI || (dirty && selectedId)) && <Button size="sm" variant="ghost" onClick={discard}><X aria-hidden />{fromAI ? 'Throw away' : 'Undo changes'}</Button>}
                    <Button size="sm" variant="outline" onClick={() => void runNow()} disabled={!selectedId || dirty || !!busy} aria-label={dirty ? 'Run now (save first)' : 'Run now'}><Play aria-hidden />Run now</Button>
                    {selectedId && <Button size="sm" variant="ghost" onClick={() => void remove()} aria-label="Delete automation"><Trash2 aria-hidden /></Button>}
                  </div>
                </div>
                <Input value={draft.description ?? ''} onChange={e => edit(d => ({ ...d, description: e.target.value }))} aria-label="What it's for" placeholder="What it's for (optional)" className="h-8" />

                {problems.length > 0 && (
                  <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/5 p-3 text-sm">
                    <div className="font-medium text-destructive">Fix these before saving:</div>
                    <ul className="list-disc pl-5">{problems.map((p, i) => <li key={i}>{p.message}</li>)}</ul>
                  </div>
                )}

                <div className="flex gap-1" role="tablist">
                  {(['steps', 'history'] as const).map(t => (
                    <Button key={t} role="tab" aria-selected={tab === t} size="sm" variant={tab === t ? 'secondary' : 'ghost'} onClick={() => setTab(t)}>
                      {t === 'steps' ? <Zap aria-hidden /> : <History aria-hidden />}{t === 'steps' ? 'Steps' : `History (${runs.length})`}
                    </Button>
                  ))}
                </div>

                {tab === 'history' ? (
                  <HistoryView runs={runs} />
                ) : (
                  <>
                    <TriggerCard schedule={draft.schedule} onChange={s => edit(d => ({ ...d, schedule: s }))} />
                    <InputsCard params={draft.parameters} onChange={p => edit(d => ({ ...d, parameters: p }))} />
                    <AddHere onClick={() => setPicking(0)} />
                    {steps.map((step, i) => (
                      <div key={`${step.id}-${i}`}>
                        <StepCard
                          index={i}
                          step={step}
                          earlier={steps.slice(0, i)}
                          params={draft.parameters}
                          folderTrigger={draft.schedule?.type === 'folder'}
                          problem={stepProblem(step.id)}
                          onChange={s => edit(d => ({ ...d, steps: d.steps.map((x, k) => (k === i ? s : x)) }))}
                          onMove={by => moveStep(i, by)}
                          onRemove={() => removeStep(i)}
                          onKeyDown={cardKeys(i)}
                          last={i === steps.length - 1}
                        />
                        <AddHere onClick={() => setPicking(i + 1)} />
                      </div>
                    ))}
                    {undo && (
                      <div className="text-sm text-muted-foreground flex items-center gap-2">
                        Removed “{undo.step.name}”.
                        <Button size="xs" variant="link" onClick={() => { const u = undo; setUndo(null); edit(d => { const s = [...d.steps]; s.splice(u.index, 0, u.step); return { ...d, steps: s }; }); }}>
                          <RotateCcw aria-hidden /> Undo
                        </Button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {picking !== null && draft && (
        <ToolPicker
          onClose={() => setPicking(null)}
          onPick={toolName => {
            const tool = stepTools().find(t => t.name === toolName);
            const step: WorkflowStep = { id: newId(steps, toolName), name: tool ? tool.name.replace(/_/g, ' ') : toolName, type: 'tool_execution', toolName, config: {}, enabled: true, continueOnError: false, order: picking };
            const at = picking;
            edit(d => { const s = [...d.steps]; s.splice(at, 0, step); return { ...d, steps: s }; });
            setPicking(null);
            requestAnimationFrame(() => document.getElementById(`step-card-${at}`)?.focus());
          }}
        />
      )}
    </div>
  );
}

function AddHere({ onClick }: { onClick: () => void }) {
  return (
    <div className="flex justify-center py-1">
      <Button size="xs" variant="ghost" onClick={onClick} aria-label="Add a step here"><Plus aria-hidden /> Add a step</Button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

const TRIGGERS: Array<{ type: WorkflowSchedule['type'] | 'manual'; label: string }> = [
  { type: 'manual', label: 'When I run it' },
  { type: 'interval', label: 'Every few minutes' },
  { type: 'daily', label: 'Every day' },
  { type: 'weekly', label: 'Every week' },
  { type: 'folder', label: 'When a folder changes' },
];

function TriggerCard({ schedule, onChange }: { schedule?: WorkflowSchedule; onChange: (s?: WorkflowSchedule) => void }) {
  const kind = schedule?.type ?? 'manual';
  const [day, time] = (schedule?.value ?? 'mon 09:00').split(' ');
  const pick = (type: string) => {
    const value = { interval: '60', daily: '09:00', weekly: 'mon 09:00', folder: '' }[type];
    onChange(type === 'manual' ? undefined : { type: type as WorkflowSchedule['type'], value });
  };
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm flex items-center gap-2"><Zap className="h-4 w-4" aria-hidden />Starts</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="What starts it">
          {TRIGGERS.map(t => (
            <Button key={t.type} size="sm" role="radio" aria-checked={kind === t.type} variant={kind === t.type ? 'secondary' : 'ghost'} onClick={() => pick(t.type)}>{t.label}</Button>
          ))}
          {schedule && !TRIGGERS.some(t => t.type === schedule.type) && <Badge variant="destructive">{schedule.type} isn’t supported: pick another</Badge>}
        </div>
        <div className="flex items-center gap-2 text-sm">
          {kind === 'manual' && <span className="text-muted-foreground">It runs when you press Run now, or when you ask the assistant to run it.</span>}
          {kind === 'interval' && (<>Every <Input type="number" min={1} value={schedule?.value ?? ''} onChange={e => onChange({ type: 'interval', value: e.target.value })} aria-label="Minutes" className="h-8 w-20" /> minutes</>)}
          {kind === 'daily' && (<>At <Input type="time" value={schedule?.value ?? ''} onChange={e => onChange({ type: 'daily', value: e.target.value })} aria-label="Time of day" className="h-8 w-32" /></>)}
          {kind === 'weekly' && (
            <>
              On
              <select className={fieldClass} value={day} aria-label="Day" onChange={e => onChange({ type: 'weekly', value: `${e.target.value} ${time ?? '09:00'}` })}>
                {DAYS.map(d => <option key={d} value={d}>{d[0].toUpperCase() + d.slice(1)}</option>)}
              </select>
              at <Input type="time" value={time ?? ''} onChange={e => onChange({ type: 'weekly', value: `${day} ${e.target.value}` })} aria-label="Time" className="h-8 w-32" />
            </>
          )}
          {kind === 'folder' && (
            <>
              <Input value={schedule?.value ?? ''} onChange={e => onChange({ type: 'folder', value: e.target.value })} aria-label="Folder to watch" placeholder="/path/to/folder" className="h-8" />
              <Button size="sm" variant="outline" onClick={async () => { const p = await openDialog({ directory: true }); if (typeof p === 'string') onChange({ type: 'folder', value: p }); }}><FolderOpen aria-hidden />Choose</Button>
            </>
          )}
        </div>
        {kind !== 'manual' && <p className="text-xs text-muted-foreground">Schedules run while File Pro is open. {kind === 'folder' && 'It notices files added, removed or changed directly in that folder, within a minute.'}</p>}
      </CardContent>
    </Card>
  );
}

function InputsCard({ params, onChange }: { params: WorkflowParameter[]; onChange: (p: WorkflowParameter[]) => void }) {
  const set = (i: number, change: Partial<WorkflowParameter>) => onChange(params.map((p, k) => (k === i ? { ...p, ...change } : p)));
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm">Inputs</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {params.length === 0 && <p className="text-xs text-muted-foreground">Values steps can use as {'{{name}}'}, like the folder to work on. Optional.</p>}
        {params.map((p, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
            <Input value={p.name} onChange={e => set(i, { name: e.target.value.replace(/\W/g, '') })} aria-label="Input name" className="h-8 w-36 font-mono" />
            <Input value={p.label ?? ''} onChange={e => set(i, { label: e.target.value })} aria-label="Label" placeholder="Label" className="h-8 w-40" />
            <Input value={p.defaultValue ?? ''} onChange={e => set(i, { defaultValue: e.target.value })} aria-label={`Value of ${p.label || p.name}`} placeholder="Value" className="h-8 flex-1 min-w-40" />
            {(p.type === 'directory' || p.type === 'file') && (
              <Button size="sm" variant="outline" aria-label="Choose" onClick={async () => { const v = await openDialog({ directory: p.type === 'directory' }); if (typeof v === 'string') set(i, { defaultValue: v }); }}><FolderOpen aria-hidden /></Button>
            )}
            <label className="flex items-center gap-1 text-xs"><Switch checked={!!p.required} onCheckedChange={v => set(i, { required: v })} aria-label="Required" />Required</label>
            <Button size="sm" variant="ghost" aria-label={`Remove input ${p.name}`} onClick={() => onChange(params.filter((_, k) => k !== i))}><X aria-hidden /></Button>
          </div>
        ))}
        <Button size="xs" variant="ghost" onClick={() => onChange([...params, { name: `input${params.length + 1}`, label: 'Folder', type: 'directory', required: true }])}><Plus aria-hidden />Add input</Button>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------------------------

interface StepCardProps {
  index: number;
  step: WorkflowStep;
  earlier: WorkflowStep[];
  params: WorkflowParameter[];
  folderTrigger: boolean;
  problem?: string;
  last: boolean;
  onChange: (s: WorkflowStep) => void;
  onMove: (by: number) => void;
  onRemove: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => void;
}

function StepCard({ index, step, earlier, params, folderTrigger, problem, last, onChange, onMove, onRemove, onKeyDown }: StepCardProps) {
  const tool = useMemo(() => stepTools().find(t => t.name === step.toolName), [step.toolName]);
  const refs = useMemo(() => [
    ...params.map(p => ({ label: `Input: ${p.label || p.name}`, ref: `{{${p.name}}}` })),
    ...earlier.map(s => ({ label: `Result of “${s.name}”`, ref: `{{steps.${s.id}.data}}` })),
    ...(folderTrigger ? [{ label: 'The watched folder', ref: '{{trigger.folder}}' }] : []),
    { label: 'The date and time now', ref: '{{timestamp}}' },
  ], [params, earlier, folderTrigger]);
  const props = Object.entries(tool?.input_schema.properties ?? {}) as Array<[string, any]>;
  const required = new Set(tool?.input_schema.required ?? []);
  const setArg = (key: string, value: any) => {
    const config = { ...step.config };
    if (value === '' || value === undefined) delete config[key];
    else config[key] = value;
    onChange({ ...step, config });
  };
  return (
    <div
      id={`step-card-${index}`}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={`Step ${index + 1}: ${step.name}. Alt+Up or Alt+Down moves it, Delete removes it.`}
      className={`rounded-lg border bg-card p-3 space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring ${problem ? 'border-destructive' : 'border-border'}`}
    >
      <div className="flex items-center gap-2">
        <Badge variant="outline" aria-hidden>{index + 1}</Badge>
        <Input value={step.name} onChange={e => onChange({ ...step, name: e.target.value })} aria-label="Step name" className="h-8 flex-1 font-medium" />
        <code className="text-xs text-muted-foreground" title="Its id, for references">{step.id}</code>
        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={index === 0} onClick={() => onMove(-1)} aria-label="Move up"><ArrowUp aria-hidden /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={last} onClick={() => onMove(1)} aria-label="Move down"><ArrowDown aria-hidden /></Button>
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={onRemove} aria-label="Remove step"><Trash2 aria-hidden /></Button>
      </div>
      <div className="text-xs text-muted-foreground">
        <span className="font-mono">{step.toolName}</span>{tool ? ` — ${tool.description.slice(0, 160)}` : ' — this tool isn’t available'}
      </div>
      {problem && <div className="text-xs text-destructive" role="alert">{problem}</div>}
      {props.length > 0 && (
        <div className="grid grid-cols-[minmax(8rem,auto)_1fr] items-start gap-x-3 gap-y-2">
          {props.map(([key, schema]) => (
            <ArgField key={key} id={`step${index}-arg-${key}`} name={key} schema={schema} required={required.has(key)} value={step.config?.[key]} refs={refs} onChange={v => setArg(key, v)} />
          ))}
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">More: only run if…, keep going on error</summary>
        <div className="mt-2 space-y-2">
          <Input
            value={step.condition ?? ''}
            onChange={e => onChange({ ...step, condition: e.target.value || undefined })}
            aria-label="Only run if"
            placeholder={earlier[0] ? `Only run if, e.g. steps.${earlier[0].id}.data.totalFiles > 0` : 'Only run if, e.g. mode == fast'}
            className="h-8 font-mono text-xs"
          />
          <label className="flex items-center gap-2 text-xs">
            <Switch checked={!!step.continueOnError} onCheckedChange={v => onChange({ ...step, continueOnError: v })} aria-label="Keep going if this step fails" />
            Keep going if this step fails
          </label>
        </div>
      </details>
    </div>
  );
}

function ArgField({ id, name, schema, required, value, refs, onChange }: { id: string; name: string; schema: any; required: boolean; value: any; refs: Array<{ label: string; ref: string }>; onChange: (v: any) => void }) {
  const isRef = typeof value === 'string' && value.includes('{{');
  const label = (
    <label htmlFor={id} className="pt-1.5 font-mono text-xs">
      {name}{required && <span className="text-destructive" aria-label="required"> *</span>}
    </label>
  );
  const insert = (
    <select className={`${fieldClass} w-28 text-xs`} aria-label={`Insert a value into ${name}`} value="" onChange={e => { if (e.target.value) onChange(e.target.value); }}>
      <option value="">Insert value…</option>
      {refs.map(r => <option key={r.ref} value={r.ref}>{r.label}</option>)}
    </select>
  );
  let control;
  if (!isRef && schema.type === 'boolean') {
    control = <Switch id={id} checked={!!value} onCheckedChange={onChange} />;
  } else if (!isRef && Array.isArray(schema.enum)) {
    control = (
      <select id={id} className={fieldClass} value={value ?? ''} onChange={e => onChange(e.target.value)}>
        <option value="">—</option>
        {schema.enum.map((o: string) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (!isRef && (schema.type === 'array' || schema.type === 'object')) {
    control = (
      <Textarea
        id={id}
        rows={2}
        defaultValue={value === undefined ? '' : JSON.stringify(value)}
        onBlur={e => { const t = e.target.value.trim(); if (!t) return onChange(undefined); try { onChange(JSON.parse(t)); } catch { onChange(t.split(',').map(s => s.trim()).filter(Boolean)); } }}
        placeholder={schema.type === 'array' ? '["*.pdf", "*.docx"]  or  *.pdf, *.docx' : '{ }'}
        className="font-mono text-xs"
      />
    );
  } else {
    const numeric = !isRef && (schema.type === 'number' || schema.type === 'integer');
    control = (
      <Input
        id={id}
        value={value ?? ''}
        onChange={e => onChange(numeric && e.target.value !== '' && !Number.isNaN(Number(e.target.value)) ? Number(e.target.value) : e.target.value)}
        placeholder={schema.description?.slice(0, 80)}
        className={`h-8 ${isRef ? 'font-mono text-xs' : ''}`}
      />
    );
  }
  return (
    <>
      {label}
      <div className="flex items-start gap-2">
        <div className="flex-1">{control}</div>
        {insert}
        {/(path|dir|folder|destination|source)/i.test(name) && schema.type === 'string' && (
          <Button size="sm" variant="outline" aria-label={`Choose a folder for ${name}`} onClick={async () => { const p = await openDialog({ directory: true }); if (typeof p === 'string') onChange(p); }}><FolderOpen aria-hidden /></Button>
        )}
      </div>
    </>
  );
}

function ToolPicker({ onPick, onClose }: { onPick: (tool: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const tools = stepTools().filter(t => q.trim().toLowerCase().split(/\s+/).every(w => `${t.name} ${t.description} ${t.category ?? ''}`.toLowerCase().includes(w)));
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onClick={onClose} onKeyDown={e => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Add a step" className="w-[34rem] max-h-[70vh] flex flex-col rounded-lg border bg-background p-4 shadow-lg" onClick={e => e.stopPropagation()}>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-medium">Add a step</h2>
          <Button size="icon" variant="ghost" onClick={onClose} aria-label="Close"><X aria-hidden /></Button>
        </div>
        <Input autoFocus value={q} onChange={e => setQ(e.target.value)} aria-label="Find a tool" placeholder="What should this step do? e.g. copy, rename, duplicates" />
        <ul className="mt-2 flex-1 overflow-auto space-y-1" aria-label="Tools">
          {tools.map(t => (
            <li key={t.name}>
              <button className="w-full rounded-md p-2 text-left hover:bg-accent focus:bg-accent focus:outline-none" onClick={() => onPick(t.name)}>
                <div className="font-mono text-sm">{t.name}</div>
                <div className="text-xs text-muted-foreground line-clamp-2">{t.description}</div>
              </button>
            </li>
          ))}
          {tools.length === 0 && <li className="p-2 text-sm text-muted-foreground">No tool matches.</li>}
        </ul>
      </div>
    </div>
  );
}

function HistoryView({ runs }: { runs: WorkflowExecution[] }) {
  if (runs.length === 0) return <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">No runs yet. Save it and press Run now.</div>;
  return (
    <ul className="space-y-2">
      {runs.map((r, i) => (
        <li key={r.id}>
          <details open={i === 0} className="rounded-md border p-2">
            <summary className="flex cursor-pointer items-center gap-2 text-sm">
              <StatusBadge status={r.status} />
              {new Date(r.startedAt).toLocaleString()}
              <span className="text-muted-foreground">· {r.triggeredBy === 'schedule' ? 'by its schedule' : r.triggeredBy === 'api' ? 'by the assistant' : 'by you'}{r.duration !== undefined ? ` · ${(r.duration / 1000).toFixed(1)}s` : ''}</span>
            </summary>
            {r.error && <div className="mt-2 text-sm text-destructive">{r.error}</div>}
            <ol className="mt-2 space-y-1">
              {r.stepResults.map(s => (
                <li key={s.stepId} className="text-sm">
                  <details>
                    <summary className="flex cursor-pointer items-center gap-2"><StatusBadge status={s.status === 'pending' && r.status !== 'running' ? 'not-reached' : s.status} />{s.stepName}</summary>
                    {s.error && <div className="text-xs text-destructive">{s.error}</div>}
                    {s.output !== undefined && <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted p-2 text-xs">{JSON.stringify(s.output?.data ?? s.output, null, 2)}</pre>}
                  </details>
                </li>
              ))}
            </ol>
          </details>
        </li>
      ))}
    </ul>
  );
}

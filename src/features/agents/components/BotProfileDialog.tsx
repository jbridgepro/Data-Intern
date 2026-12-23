/**
 * Dialog for creating or editing a durable Bot profile with:
 * - AI Connection & model selection
 * - Thinking effort
 * - Standing instructions
 * - Per-tool approval grants & automation access
 */

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { Bot, FolderPlus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, focusFirstInvalid } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import type { AgentConfig, ToolGrantDecision } from '../types';
import { aiConnectionService } from '../../ai-connections/aiConnectionService';
import type { AiConnectionSummary, ThinkingEffort } from '../../ai-connections/types';

interface BotProfileDialogProps {
  open: boolean;
  initialBot?: AgentConfig | null;
  onClose: () => void;
  onSave: (data: {
    name: string;
    description: string;
    aiConnectionId?: string;
    model?: string;
    thinkingEffort: ThinkingEffort;
    standingInstructions?: string;
    allowAutomations: boolean;
    canDelegate: boolean;
    memoryEnabled: boolean;
    contextPaths: string[];
    toolGrants: Record<string, ToolGrantDecision>;
  }) => void;
}

const KEY_TOOLS = [
  'analyze_directory',
  'organize_files',
  'delete_files',
  'execute_terminal_command',
  'create_workflow',
  'run_workflow',
];

export function BotProfileDialog({ open, initialBot, onClose, onSave }: BotProfileDialogProps) {
  const [connections, setConnections] = useState<AiConnectionSummary[]>([]);
  const formRef = useRef<HTMLFormElement>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [name, setName] = useState(initialBot?.name ?? '');
  const [description, setDescription] = useState(initialBot?.description ?? '');
  const [aiConnectionId, setAiConnectionId] = useState(initialBot?.aiConnectionId ?? '');
  const [model, setModel] = useState(initialBot?.model ?? '');
  const [thinkingEffort, setThinkingEffort] = useState<ThinkingEffort>(
    initialBot?.thinkingEffort ?? 'medium',
  );
  const [standingInstructions, setStandingInstructions] = useState(
    initialBot?.standingInstructions ?? '',
  );
  const [allowAutomations, setAllowAutomations] = useState(initialBot?.allowAutomations ?? true);
  const [canDelegate, setCanDelegate] = useState(initialBot?.canDelegate ?? false);
  const [memoryEnabled, setMemoryEnabled] = useState(initialBot?.memoryEnabled ?? true);
  const [contextPaths, setContextPaths] = useState<string[]>(initialBot?.contextPaths ?? []);
  const [toolGrants, setToolGrants] = useState<Record<string, ToolGrantDecision>>(
    initialBot?.toolGrants ?? {},
  );

  useEffect(() => {
    if (!open) return;
    void aiConnectionService.refresh().then(setConnections);
    setNameError(null);
    setName(initialBot?.name ?? '');
    setDescription(initialBot?.description ?? '');
    setAiConnectionId(initialBot?.aiConnectionId ?? '');
    setModel(initialBot?.model ?? '');
    setThinkingEffort(initialBot?.thinkingEffort ?? 'medium');
    setStandingInstructions(initialBot?.standingInstructions ?? '');
    setAllowAutomations(initialBot?.allowAutomations ?? true);
    setCanDelegate(initialBot?.canDelegate ?? false);
    setMemoryEnabled(initialBot?.memoryEnabled ?? true);
    setContextPaths(initialBot?.contextPaths ?? []);
    setToolGrants(initialBot?.toolGrants ?? {});
  }, [open, initialBot]);

  const addContextFile = async () => {
    try {
      const picked = await openDialog({
        multiple: true,
        directory: false,
        title: 'Pin Project Context Files',
      });
      if (!picked) return;
      const next = Array.isArray(picked) ? picked : [picked];
      setContextPaths((prev) => Array.from(new Set([...prev, ...next])));
    } catch {
      // ignore cancelled dialog
    }
  };

  if (!open) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setNameError('Enter a name for this Bot.');
      focusFirstInvalid(formRef.current);
      return;
    }
    onSave({
      name: name.trim(),
      description: description.trim(),
      aiConnectionId: aiConnectionId || undefined,
      model: model.trim() || undefined,
      thinkingEffort,
      standingInstructions: standingInstructions.trim() || undefined,
      allowAutomations,
      canDelegate,
      memoryEnabled,
      contextPaths,
      toolGrants,
    });
    onClose();
  };

  const setGrant = (tool: string, decision: ToolGrantDecision) => {
    setToolGrants((prev) => ({ ...prev, [tool]: decision }));
  };

  return (
    <Dialog
      title={
        <>
          <Bot className="h-5 w-5 text-primary" />
          {initialBot ? `Configure ${initialBot.name}` : 'Create New Bot'}
        </>
      }
      onClose={onClose}
      closeOnBackdrop={false}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="bot-profile-form">
            Save Bot
          </Button>
        </>
      }
    >
        <form
          id="bot-profile-form"
          ref={formRef}
          noValidate
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          <Field label="Bot Name" error={nameError}>
            {(control) => (
              <Input
                {...control}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameError(null);
                }}
                placeholder="e.g. Media Archivist"
              />
            )}
          </Field>

          <div className="space-y-1.5">
            <Label htmlFor="bot-desc">Role / Description</Label>
            <Input
              id="bot-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this Bot specializes in"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="bot-conn">AI Connection</Label>
              <select
                id="bot-conn"
                value={aiConnectionId}
                onChange={(e) => setAiConnectionId(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              >
                <option value="">Workspace Default</option>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.defaultModel})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bot-effort">Thinking Effort</Label>
              <select
                id="bot-effort"
                value={thinkingEffort}
                onChange={(e) => setThinkingEffort(e.target.value as ThinkingEffort)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-sm text-foreground"
              >
                <option value="low">Low (Fast)</option>
                <option value="medium">Medium (Balanced)</option>
                <option value="high">High (Deep Reasoning)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bot-model">Model Override (optional)</Label>
            <Input
              id="bot-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Leave blank to use connection default"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="bot-instructions">Standing Instructions</Label>
            <Textarea
              id="bot-instructions"
              rows={3}
              value={standingInstructions}
              onChange={(e) => setStandingInstructions(e.target.value)}
              placeholder="Persistent rules, naming conventions, or automation preferences for this Bot..."
            />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div>
              <div className="text-sm font-medium text-foreground">Automations Access</div>
              <div className="text-xs text-muted-foreground">
                Allow this Bot to create, schedule, and run workflows.
              </div>
            </div>
            <Switch checked={allowAutomations} onCheckedChange={setAllowAutomations} aria-label="Automations Access" />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div>
              <div className="text-sm font-medium text-foreground">Multi-Bot Delegation</div>
              <div className="text-xs text-muted-foreground">
                Allow this Bot to act as a Manager and delegate subtasks to specialist Bots.
              </div>
            </div>
            <Switch checked={canDelegate} onCheckedChange={setCanDelegate} aria-label="Multi-Bot Delegation" />
          </div>

          <div className="flex items-center justify-between rounded-lg border border-border p-3">
            <div>
              <div className="text-sm font-medium text-foreground">Shared Workspace Memory</div>
              <div className="text-xs text-muted-foreground">
                Inherit workspace rules and save learned preferences across sessions.
              </div>
            </div>
            <Switch checked={memoryEnabled} onCheckedChange={setMemoryEnabled} aria-label="Shared Workspace Memory" />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">Project Context Container</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void addContextFile()} className="h-7 gap-1 text-xs">
                <FolderPlus className="h-3.5 w-3.5" />
                Pin Files
              </Button>
            </div>
            {contextPaths.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No pinned reference files. Pin READMEs, rules, or schemas to ground this Bot.
              </p>
            ) : (
              <div className="space-y-1 rounded-lg border border-border p-2">
                {contextPaths.map((p) => (
                  <div key={p} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-mono text-foreground" title={p}>{p}</span>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="h-6 w-6 shrink-0"
                      aria-label={`Unpin ${p}`}
                      onClick={() => setContextPaths((prev) => prev.filter((x) => x !== p))}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Tool Approval Policy</p>
            <div className="space-y-1.5 rounded-lg border border-border p-2.5">
              {KEY_TOOLS.map((tool) => {
                const val = toolGrants[tool] ?? 'ask';
                return (
                  <div key={tool} className="flex items-center justify-between gap-2 text-xs">
                    <code className="font-mono text-foreground">{tool}</code>
                    <select
                      aria-label={`Approval for ${tool}`}
                      value={val}
                      onChange={(e) => setGrant(tool, e.target.value as ToolGrantDecision)}
                      className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="allow">Allow</option>
                      <option value="ask">Ask</option>
                      <option value="deny">Deny</option>
                    </select>
                  </div>
                );
              })}
            </div>
          </div>
        </form>
    </Dialog>
  );
}

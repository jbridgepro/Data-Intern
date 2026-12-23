/**
 * Bot Command Center: unified hub combining:
 * - Proactive Morning Brief (Claude Duet)
 * - Persistent Multi-Step Missions (ChatGPT Dots)
 * - Multi-Bot Activity, Roster & Instant Halt (Grok Bot)
 * - Versioned Artifacts & Shared Workspace Memory (OpenBot)
 */

import { useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckCircle2,
  Download,
  FileCode2,
  Loader2,
  OctagonX,
  Pause,
  Pin,
  Play,
  Plus,
  RefreshCw,
  Settings2,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react';
import { PageHeader } from '@/components/layout/PageHeader';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { useAgentManager } from './hooks/useAgentManager';
import { agentService } from './services/agentService';
import { missionStore, type BotMission, type MissionSchedule } from './services/missionStore';
import {
  generateMorningBrief,
  loadCachedBrief,
  type MorningBrief,
} from './services/morningBriefService';
import {
  botActivityBus,
  type ActiveBotRun,
  type BotActivityEvent,
} from './services/botActivityBus';
import { artifactStore, type BotArtifact } from './services/artifactStore';
import {
  botMemoryStore,
  type BotMemoryItem,
  type MemoryCategory,
  type MemoryScope,
} from './services/botMemoryStore';
import { confirmDelete } from '@/components/ui/confirm';
import { BotProfileDialog } from './components/BotProfileDialog';
import { ApprovalCard } from '../ai-assistant/components/ApprovalCard';
import type { AgentConfig, BotApprovalRequest } from './types';
import type { ApprovalDecision } from './utils/botRunner';

type CenterTab = 'brief' | 'missions' | 'activity' | 'artifacts';

export function BotCommandCenter() {
  const { agents, updateAgent } = useAgentManager();
  const [tab, setTab] = useState<CenterTab>('brief');

  // Brief state
  const [brief, setBrief] = useState<MorningBrief | null>(() => loadCachedBrief());
  const [refreshingBrief, setRefreshingBrief] = useState(false);

  // Missions state
  const [missions, setMissions] = useState<BotMission[]>(() => missionStore.getAll());
  const [newTitle, setNewTitle] = useState('');
  const [newGoal, setNewGoal] = useState('');
  const [newMilestones, setNewMilestones] = useState('');
  const [newSchedule, setNewSchedule] = useState<MissionSchedule>('daily');
  const [newBotId, setNewBotId] = useState<string>('');
  const [missionError, setMissionError] = useState<string | null>(null);

  // Activity state
  const [events, setEvents] = useState<BotActivityEvent[]>([]);
  const [activeRuns, setActiveRuns] = useState<ActiveBotRun[]>([]);

  // Artifacts & Memory state
  const [artifacts, setArtifacts] = useState<BotArtifact[]>([]);
  const [selectedArtifactId, setSelectedArtifactId] = useState<string | null>(null);
  const [selectedVersion, setSelectedVersion] = useState<number>(1);
  const [memories, setMemories] = useState<BotMemoryItem[]>([]);
  const [memContent, setMemContent] = useState('');
  const [memScope, setMemScope] = useState<MemoryScope>('workspace');
  const [memCategory, setMemCategory] = useState<MemoryCategory>('rule');

  // Bot Profile Dialog & Live Approval
  const [profileOpen, setProfileOpen] = useState(false);
  const [editingBot, setEditingBot] = useState<AgentConfig | null>(null);
  const [pendingApproval, setPendingApproval] = useState<{
    request: BotApprovalRequest;
    resolve: (d: ApprovalDecision) => void;
  } | null>(null);

  useEffect(() => {
    const u1 = missionStore.subscribe(setMissions);
    const u2 = botActivityBus.subscribe((ev, runs) => {
      setEvents(ev);
      setActiveRuns(runs);
    });
    const u3 = artifactStore.subscribe(setArtifacts);
    const u4 = botMemoryStore.subscribe(setMemories);
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, []);

  useEffect(() => {
    if (!brief) {
      void handleRefreshBrief();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!newBotId && agents.length > 0) {
      const coord = agents.find((a) => a.canDelegate) ?? agents[0];
      setNewBotId(coord.id);
    }
  }, [agents, newBotId]);

  const handleRefreshBrief = async () => {
    setRefreshingBrief(true);
    try {
      const next = await generateMorningBrief();
      setBrief(next);
    } finally {
      setRefreshingBrief(false);
    }
  };

  const askApproval = (request: BotApprovalRequest) =>
    new Promise<ApprovalDecision>((resolve) => {
      setPendingApproval({ request, resolve });
    });

  const handleCreateMission = () => {
    if (!newTitle.trim() || !newGoal.trim() || !newBotId) return;
    missionStore.create({
      title: newTitle,
      goal: newGoal,
      botId: newBotId,
      schedule: newSchedule,
      milestones: newMilestones
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    });
    setNewTitle('');
    setNewGoal('');
    setNewMilestones('');
  };

  const handleRunMission = async (id: string) => {
    setMissionError(null);
    try {
      await missionStore.runMission(id, askApproval);
    } catch (e: any) {
      setMissionError(e?.message || String(e));
    }
  };

  const selectedArtifact = artifacts.find((a) => a.id === selectedArtifactId) ?? artifacts[0] ?? null;
  const activeArtifactVersion =
    selectedArtifact?.versions.find((v) => v.version === selectedVersion) ??
    selectedArtifact?.versions[selectedArtifact.versions.length - 1] ??
    null;

  return (
    <div className="h-full flex flex-col overflow-hidden bg-background text-foreground">
      <PageHeader
        title="Bot Command Center"
        subtitle="Proactive Briefs, Persistent Missions, Multi-Bot Orchestration, Versioned Artifacts & Shared Memory"
        icon={Bot}
        toolId="bot-command-center"
        right={
          <div className="flex items-center gap-2">
            {activeRuns.length > 0 && (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => botActivityBus.haltAll()}
                className="gap-1.5"
              >
                <OctagonX className="h-4 w-4" />
                Halt All ({activeRuns.length})
              </Button>
            )}
            <Button
              size="sm"
              onClick={() => {
                setEditingBot(null);
                setProfileOpen(true);
              }}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" />
              New Bot
            </Button>
          </div>
        }
      />

      {/* Tab Bar */}
      <div className="px-6 pt-3 pb-2 border-b border-border flex flex-wrap gap-2">
        {(
          [
            { id: 'brief', label: 'Morning Brief', icon: Sparkles },
            { id: 'missions', label: `Missions (${missions.length})`, icon: Target },
            { id: 'activity', label: `Activity & Roster (${activeRuns.length} live)`, icon: Activity },
            { id: 'artifacts', label: `Artifacts (${artifacts.length}) & Memory`, icon: FileCode2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <Button
              key={item.id}
              size="sm"
              variant={active ? 'default' : 'outline'}
              onClick={() => setTab(item.id)}
              className="gap-1.5"
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </Button>
          );
        })}
      </div>

      {/* Live Approval Gate */}
      {pendingApproval && (
        <div className="px-6 pt-4">
          <ApprovalCard
            request={pendingApproval.request}
            onDecide={(decision) => {
              pendingApproval.resolve(decision);
              setPendingApproval(null);
            }}
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6 space-y-6">
        {tab === 'brief' && (
          <div className="space-y-4 max-w-4xl">
            <Card className="border-border bg-card text-card-foreground">
              <CardHeader className="flex flex-row items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <CardTitle className="text-lg">
                      {brief?.headline ?? 'Preparing your workspace brief…'}
                    </CardTitle>
                    {brief?.generatedByAI && <Badge variant="secondary">AI Synthesized</Badge>}
                  </div>
                  <CardDescription className="mt-1">
                    {brief
                      ? `Updated ${new Date(brief.generatedAt).toLocaleTimeString()}`
                      : 'Aggregating approvals, missions, and recent artifacts'}
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleRefreshBrief()}
                  disabled={refreshingBrief}
                  className="gap-1.5"
                >
                  {refreshingBrief ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Refresh Brief
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {brief && (
                  <>
                    <p className="text-sm text-foreground leading-relaxed">{brief.summary}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-lg border border-border bg-background p-3">
                        <div className="text-xs text-muted-foreground">Needs You</div>
                        <div className="text-xl font-bold text-foreground">
                          {brief.stats.needsYouApprovals}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background p-3">
                        <div className="text-xs text-muted-foreground">Active Missions</div>
                        <div className="text-xl font-bold text-foreground">
                          {brief.stats.activeMissions}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background p-3">
                        <div className="text-xs text-muted-foreground">Recent Artifacts</div>
                        <div className="text-xl font-bold text-foreground">
                          {brief.stats.recentArtifacts}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border bg-background p-3">
                        <div className="text-xs text-muted-foreground">Automations</div>
                        <div className="text-xl font-bold text-foreground">
                          {brief.stats.recentAutomations}
                        </div>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Recommended Priorities
                      </h4>
                      <ul className="space-y-1.5">
                        {brief.priorities.map((p, i) => (
                          <li
                            key={i}
                            className="flex items-start gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm text-foreground"
                          >
                            <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                            <span>{p}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {tab === 'missions' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <Card className="border-border bg-card text-card-foreground">
              <CardHeader>
                <CardTitle className="text-base">New Persistent Mission</CardTitle>
                <CardDescription>
                  Durable goals that track milestones and checkpoints across restarts.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="m-title">Mission Title</Label>
                  <Input
                    id="m-title"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="e.g. Weekly Downloads Audit"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="m-goal">Goal</Label>
                  <Textarea
                    id="m-goal"
                    rows={3}
                    value={newGoal}
                    onChange={(e) => setNewGoal(e.target.value)}
                    placeholder="Describe the ongoing objective and desired outcomes..."
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="m-ms">Milestones (one per line)</Label>
                  <Textarea
                    id="m-ms"
                    rows={3}
                    value={newMilestones}
                    onChange={(e) => setNewMilestones(e.target.value)}
                    placeholder={'Scan directory for large/duplicate files\nPublish cleanup report artifact'}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label htmlFor="m-bot">Assigned Bot</Label>
                    <select
                      id="m-bot"
                      value={newBotId}
                      onChange={(e) => setNewBotId(e.target.value)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="m-sched">Schedule</Label>
                    <select
                      id="m-sched"
                      value={newSchedule}
                      onChange={(e) => setNewSchedule(e.target.value as MissionSchedule)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="manual">Manual</option>
                      <option value="hourly">Hourly</option>
                      <option value="daily">Daily</option>
                      <option value="weekly">Weekly</option>
                    </select>
                  </div>
                </div>
                <Button
                  className="w-full"
                  disabled={!newTitle.trim() || !newGoal.trim()}
                  onClick={handleCreateMission}
                >
                  Create Mission
                </Button>
              </CardContent>
            </Card>

            <div className="lg:col-span-2 space-y-3">
              {missionError && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {missionError}
                </div>
              )}
              {missions.length === 0 ? (
                <Card className="border-dashed border-border bg-card p-8 text-center text-sm text-muted-foreground">
                  No persistent missions yet. Create one on the left to let a Bot work toward a multi-step goal.
                </Card>
              ) : (
                missions.map((m) => {
                  const bot = agents.find((a) => a.id === m.botId);
                  const running = missionStore.isRunning(m.id);
                  const doneCount = m.milestones.filter((ms) => ms.done).length;
                  return (
                    <Card key={m.id} className="border-border bg-card text-card-foreground">
                      <CardHeader className="pb-2 flex flex-row items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <CardTitle className="text-base">{m.title}</CardTitle>
                            <Badge variant={m.status === 'active' ? 'default' : 'secondary'}>
                              {m.status}
                            </Badge>
                            <Badge variant="outline">{m.schedule}</Badge>
                          </div>
                          <CardDescription className="mt-1">
                            Owner: {bot?.name ?? 'Unknown Bot'} · {m.goal}
                          </CardDescription>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            size="sm"
                            variant="default"
                            disabled={running}
                            onClick={() => void handleRunMission(m.id)}
                            className="gap-1"
                          >
                            {running ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Play className="h-3.5 w-3.5" />
                            )}
                            Run
                          </Button>
                          <Button
                            size="icon"
                            variant="outline"
                            title={m.status === 'paused' ? 'Resume' : 'Pause'}
                            onClick={() =>
                              missionStore.update(m.id, {
                                status: m.status === 'paused' ? 'active' : 'paused',
                              })
                            }
                          >
                            <Pause className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Delete mission"
                            onClick={async () => {
                              const confirmed = await confirmDelete({
                                title: 'Delete this mission?',
                                description: 'Its milestones and progress are removed. This cannot be undone.',
                                confirmLabel: 'Delete',
                              });
                              if (confirmed) missionStore.remove(m.id);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {m.milestones.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-xs text-muted-foreground">
                              Milestones ({doneCount}/{m.milestones.length})
                            </div>
                            {m.milestones.map((ms) => (
                              <label
                                key={ms.id}
                                className="flex items-center gap-2 text-xs cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={ms.done}
                                  onChange={() => missionStore.toggleMilestone(m.id, ms.id)}
                                />
                                <span className={cn(ms.done && 'line-through text-muted-foreground')}>
                                  {ms.title}
                                </span>
                              </label>
                            ))}
                          </div>
                        )}
                        {m.lastError && (
                          <p className="text-xs text-destructive">Last error: {m.lastError}</p>
                        )}
                        {m.checkpoints[0] && (
                          <div className="rounded-md border border-border bg-muted/30 p-2.5 text-xs">
                            <div className="font-medium text-foreground mb-1">
                              Latest Checkpoint ({new Date(m.checkpoints[0].timestamp).toLocaleString()})
                            </div>
                            <p className="text-muted-foreground whitespace-pre-wrap line-clamp-4">
                              {m.checkpoints[0].summary}
                            </p>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
          </div>
        )}

        {tab === 'activity' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-border bg-card text-card-foreground">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Bot Roster</CardTitle>
                  <CardDescription>Configure delegation, context containers, and models.</CardDescription>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingBot(null);
                    setProfileOpen(true);
                  }}
                >
                  + New Bot
                </Button>
              </CardHeader>
              <CardContent className="space-y-2">
                {agents.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-medium text-sm text-foreground truncate">
                          {a.name}
                        </span>
                        {a.canDelegate && <Badge variant="secondary">Manager</Badge>}
                        {a.contextPaths && a.contextPaths.length > 0 && (
                          <Badge variant="outline">{a.contextPaths.length} ctx</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">{a.description}</p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingBot(a);
                        setProfileOpen(true);
                      }}
                      className="gap-1 shrink-0"
                    >
                      <Settings2 className="h-3.5 w-3.5" />
                      Configure
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card className="border-border bg-card text-card-foreground">
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Live Activity & Delegations</CardTitle>
                  <CardDescription>Real-time tool calls, handoffs, and run status.</CardDescription>
                </div>
                {events.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => botActivityBus.clearEvents()}>
                    Clear
                  </Button>
                )}
              </CardHeader>
              <CardContent className="space-y-2 max-h-[520px] overflow-y-auto">
                {events.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No live Bot activity yet. Run a Mission or message a Bot in Chat.
                  </p>
                ) : (
                  events.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-md border border-border bg-background px-3 py-2 text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">{ev.botName}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {ev.kind}
                        </Badge>
                      </div>
                      <div className="text-foreground">{ev.message}</div>
                      {ev.detail && (
                        <div className="text-muted-foreground font-mono truncate">{ev.detail}</div>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {tab === 'artifacts' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border-border bg-card text-card-foreground">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <FileCode2 className="h-4 w-4 text-primary" />
                  Versioned Artifacts
                </CardTitle>
                <CardDescription>
                  Reports, plans, SQL, CSV, and code published by Bots.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {artifacts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No artifacts published yet. Bots can call <code>publish_artifact</code> to save structured outputs here.
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1.5">
                      {artifacts.map((a) => (
                        <Button
                          key={a.id}
                          size="sm"
                          variant={selectedArtifact?.id === a.id ? 'default' : 'outline'}
                          onClick={() => {
                            setSelectedArtifactId(a.id);
                            setSelectedVersion(a.versions[a.versions.length - 1]?.version ?? 1);
                          }}
                        >
                          {a.title} (v{a.versions.length})
                        </Button>
                      ))}
                    </div>
                    {selectedArtifact && activeArtifactVersion && (
                      <div className="space-y-2 rounded-lg border border-border bg-background p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-xs text-muted-foreground">
                            By <strong className="text-foreground">{selectedArtifact.botName}</strong> ·{' '}
                            {selectedArtifact.kind}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={activeArtifactVersion.version}
                              onChange={(e) => setSelectedVersion(Number(e.target.value))}
                              className="h-7 rounded border border-input bg-background px-2 text-xs text-foreground"
                            >
                              {selectedArtifact.versions.map((v) => (
                                <option key={v.version} value={v.version}>
                                  v{v.version}
                                </option>
                              ))}
                            </select>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void artifactStore.exportToDisk(
                                  selectedArtifact,
                                  activeArtifactVersion.version,
                                )
                              }
                              className="h-7 gap-1 text-xs"
                            >
                              <Download className="h-3 w-3" />
                              Export
                            </Button>
                          </div>
                        </div>
                        <pre className="max-h-72 overflow-auto rounded bg-muted/40 p-2.5 text-xs font-mono whitespace-pre-wrap text-foreground">
                          {activeArtifactVersion.content}
                        </pre>
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <Card className="border-border bg-card text-card-foreground">
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <Brain className="h-4 w-4 text-primary" />
                  Unified Workspace & Bot Memory
                </CardTitle>
                <CardDescription>
                  Rules and preferences inherited by every Bot automatically.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2">
                  <Textarea
                    rows={2}
                    value={memContent}
                    onChange={(e) => setMemContent(e.target.value)}
                    placeholder="e.g. Always organize invoices by YYYY/MM and never delete PDFs without approval."
                  />
                  <div className="flex items-center gap-2">
                    <select
                      value={memScope}
                      onChange={(e) => setMemScope(e.target.value as MemoryScope)}
                      className="h-8 rounded border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="workspace">Workspace-wide</option>
                      <option value="bot">Bot-specific</option>
                    </select>
                    <select
                      value={memCategory}
                      onChange={(e) => setMemCategory(e.target.value as MemoryCategory)}
                      className="h-8 rounded border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="rule">Rule</option>
                      <option value="preference">Preference</option>
                      <option value="fact">Fact</option>
                      <option value="project">Project</option>
                    </select>
                    <Button
                      size="sm"
                      disabled={!memContent.trim()}
                      onClick={() => {
                        botMemoryStore.add({
                          scope: memScope,
                          category: memCategory,
                          content: memContent,
                          pinned: true,
                        });
                        setMemContent('');
                      }}
                    >
                      Save Memory
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {memories.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No saved memories yet.</p>
                  ) : (
                    memories.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-start justify-between gap-2 rounded-md border border-border bg-background p-2.5 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline" className="text-[10px]">
                              {m.scope}
                            </Badge>
                            <Badge variant="secondary" className="text-[10px]">
                              {m.category}
                            </Badge>
                          </div>
                          <p className="text-foreground">{m.content}</p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            onClick={() => botMemoryStore.togglePin(m.id)}
                            title={m.pinned ? 'Unpin' : 'Pin'}
                          >
                            <Pin
                              className={cn(
                                'h-3.5 w-3.5',
                                m.pinned ? 'text-primary fill-primary' : 'text-muted-foreground',
                              )}
                            />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-6 w-6"
                            aria-label="Delete memory"
                            onClick={async () => {
                              const confirmed = await confirmDelete({
                                title: 'Delete this memory?',
                                description: 'Bots will no longer use it. This cannot be undone.',
                                confirmLabel: 'Delete',
                              });
                              if (confirmed) botMemoryStore.remove(m.id);
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                          </Button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </div>

      <BotProfileDialog
        open={profileOpen}
        initialBot={editingBot}
        onClose={() => setProfileOpen(false)}
        onSave={(data) => {
          if (editingBot) {
            updateAgent(editingBot.id, data);
          } else {
            agentService.createCustomBot(data);
          }
        }}
      />
    </div>
  );
}

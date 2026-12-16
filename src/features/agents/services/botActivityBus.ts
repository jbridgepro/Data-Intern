/**
 * Real-time Bot Activity & Halt Bus (ChatGPT Dots / Grok Bot telemetry pattern).
 * Tracks live Bot turns, tool calls, delegations, approvals, and allows instant Halt.
 */

export type BotActivityKind =
  | 'run-started'
  | 'turn'
  | 'tool-call'
  | 'delegation'
  | 'approval-needed'
  | 'artifact-created'
  | 'memory-saved'
  | 'run-completed'
  | 'run-error'
  | 'run-halted';

export interface BotActivityEvent {
  id: string;
  runId: string;
  botId: string;
  botName: string;
  kind: BotActivityKind;
  message: string;
  detail?: string;
  timestamp: number;
}

export interface ActiveBotRun {
  runId: string;
  botId: string;
  botName: string;
  missionId?: string;
  startedAt: number;
  halted: boolean;
}

type ActivityListener = (events: BotActivityEvent[], activeRuns: ActiveBotRun[]) => void;

const MAX_EVENTS = 250;

class BotActivityBus {
  private events: BotActivityEvent[] = [];
  private activeRuns = new Map<string, ActiveBotRun>();
  private listeners = new Set<ActivityListener>();

  subscribe(listener: ActivityListener): () => void {
    this.listeners.add(listener);
    listener([...this.events], Array.from(this.activeRuns.values()));
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    const evSnap = [...this.events];
    const runSnap = Array.from(this.activeRuns.values());
    for (const l of this.listeners) l(evSnap, runSnap);
  }

  startRun(botId: string, botName: string, missionId?: string): string {
    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this.activeRuns.set(runId, {
      runId,
      botId,
      botName,
      missionId,
      startedAt: Date.now(),
      halted: false,
    });
    this.emit({
      runId,
      botId,
      botName,
      kind: 'run-started',
      message: `${botName} started a run`,
    });
    return runId;
  }

  haltRun(runId: string) {
    const run = this.activeRuns.get(runId);
    if (!run) return;
    run.halted = true;
    this.emit({
      runId,
      botId: run.botId,
      botName: run.botName,
      kind: 'run-halted',
      message: `${run.botName} was halted by user`,
    });
  }

  haltAll() {
    for (const runId of this.activeRuns.keys()) {
      this.haltRun(runId);
    }
  }

  isHalted(runId: string): boolean {
    return this.activeRuns.get(runId)?.halted ?? false;
  }

  endRun(runId: string, status: 'completed' | 'error' | 'halted', message: string) {
    const run = this.activeRuns.get(runId);
    if (run) {
      this.activeRuns.delete(runId);
      this.emit({
        runId,
        botId: run.botId,
        botName: run.botName,
        kind:
          status === 'completed'
            ? 'run-completed'
            : status === 'halted'
              ? 'run-halted'
              : 'run-error',
        message,
      });
    }
  }

  emit(event: Omit<BotActivityEvent, 'id' | 'timestamp'>) {
    this.events.unshift({
      ...event,
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: Date.now(),
    });
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }
    this.notify();
  }

  getEvents(): BotActivityEvent[] {
    return [...this.events];
  }

  getActiveRuns(): ActiveBotRun[] {
    return Array.from(this.activeRuns.values());
  }

  clearEvents() {
    this.events = [];
    this.notify();
  }
}

export const botActivityBus = new BotActivityBus();

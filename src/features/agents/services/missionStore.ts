/**
 * Persistent Multi-Step Missions store & runner (ChatGPT Dots pattern).
 * Missions persist across restarts, track milestones & checkpoints, and run on schedule or on demand.
 */

import { agentService } from './agentService';
import type { BotApprovalRequest } from '../types';
import type { ApprovalDecision } from '../utils/botRunner';

const STORAGE_KEY = 'filepro-bot-missions-v1';

export type MissionSchedule = 'manual' | 'hourly' | 'daily' | 'weekly';
export type MissionStatus = 'active' | 'paused' | 'waiting-approval' | 'completed' | 'error';

export interface MissionMilestone {
  id: string;
  title: string;
  done: boolean;
  completedAt?: number;
}

export interface MissionCheckpoint {
  id: string;
  timestamp: number;
  summary: string;
  toolsUsed: string[];
  artifactIds?: string[];
}

export interface BotMission {
  id: string;
  title: string;
  goal: string;
  botId: string;
  targetDirectory?: string;
  schedule: MissionSchedule;
  status: MissionStatus;
  milestones: MissionMilestone[];
  checkpoints: MissionCheckpoint[];
  lastRunAt?: number;
  lastError?: string;
  createdAt: number;
  updatedAt: number;
}

type MissionListener = (missions: BotMission[]) => void;

const SCHEDULE_MS: Record<Exclude<MissionSchedule, 'manual'>, number> = {
  hourly: 60 * 60_000,
  daily: 24 * 60 * 60_000,
  weekly: 7 * 24 * 60 * 60_000,
};

export function isMissionDue(mission: BotMission, now = Date.now()): boolean {
  if (mission.status !== 'active' || mission.schedule === 'manual') return false;
  if (!mission.lastRunAt) return true;
  return now - mission.lastRunAt >= SCHEDULE_MS[mission.schedule];
}

class MissionStore {
  private missions: BotMission[] = [];
  private runningIds = new Set<string>();
  private listeners = new Set<MissionListener>();

  constructor() {
    this.load();
  }

  private load() {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) this.missions = parsed;
      }
    } catch {
      this.missions = [];
    }
  }

  private save() {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.missions));
      } catch {
        // ignore quota errors
      }
    }
    this.notify();
  }

  private notify() {
    const snap = [...this.missions];
    for (const l of this.listeners) l(snap);
  }

  subscribe(listener: MissionListener): () => void {
    this.listeners.add(listener);
    listener([...this.missions]);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getAll(): BotMission[] {
    return [...this.missions].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  getById(id: string): BotMission | undefined {
    return this.missions.find((m) => m.id === id);
  }

  isRunning(id: string): boolean {
    return this.runningIds.has(id);
  }

  create(input: {
    title: string;
    goal: string;
    botId: string;
    targetDirectory?: string;
    schedule?: MissionSchedule;
    milestones?: string[];
  }): BotMission {
    const now = Date.now();
    const mission: BotMission = {
      id: `mis-${now}-${Math.random().toString(36).slice(2, 7)}`,
      title: input.title.trim(),
      goal: input.goal.trim(),
      botId: input.botId,
      targetDirectory: input.targetDirectory?.trim() || undefined,
      schedule: input.schedule ?? 'manual',
      status: 'active',
      milestones: (input.milestones ?? [])
        .map((t) => t.trim())
        .filter(Boolean)
        .map((title, idx) => ({
          id: `ms-${now}-${idx}`,
          title,
          done: false,
        })),
      checkpoints: [],
      createdAt: now,
      updatedAt: now,
    };
    this.missions.unshift(mission);
    this.save();
    return mission;
  }

  update(id: string, patch: Partial<BotMission>) {
    const idx = this.missions.findIndex((m) => m.id === id);
    if (idx === -1) return;
    this.missions[idx] = {
      ...this.missions[idx],
      ...patch,
      updatedAt: Date.now(),
    };
    this.save();
  }

  toggleMilestone(missionId: string, milestoneId: string) {
    const m = this.missions.find((item) => item.id === missionId);
    if (!m) return;
    m.milestones = m.milestones.map((ms) =>
      ms.id === milestoneId
        ? { ...ms, done: !ms.done, completedAt: !ms.done ? Date.now() : undefined }
        : ms,
    );
    if (m.milestones.length > 0 && m.milestones.every((ms) => ms.done)) {
      m.status = 'completed';
    }
    m.updatedAt = Date.now();
    this.save();
  }

  remove(id: string) {
    this.missions = this.missions.filter((m) => m.id !== id);
    this.save();
  }

  async runMission(
    id: string,
    onApprovalNeeded?: (request: BotApprovalRequest) => Promise<ApprovalDecision>,
  ): Promise<MissionCheckpoint> {
    const mission = this.getById(id);
    if (!mission) throw new Error('Mission not found.');
    if (this.runningIds.has(id)) throw new Error('Mission is already running.');

    this.runningIds.add(id);
    this.update(id, { lastError: undefined });

    try {
      const nextMilestone = mission.milestones.find((ms) => !ms.done);
      const recentCheckpoints = mission.checkpoints
        .slice(0, 3)
        .map((c) => `- ${new Date(c.timestamp).toLocaleString()}: ${c.summary}`)
        .join('\n');

      const prompt = [
        `Persistent Mission: "${mission.title}"`,
        `Overall Goal: ${mission.goal}`,
        nextMilestone ? `Current Next Milestone: ${nextMilestone.title}` : '',
        recentCheckpoints ? `Previous Checkpoints:\n${recentCheckpoints}` : '',
        'Execute the next actionable step using your tools, publish a structured artifact if helpful, and provide a concise checkpoint summary.',
      ]
        .filter(Boolean)
        .join('\n\n');

      const result = await agentService.runBotPrompt(
        mission.botId,
        prompt,
        mission.targetDirectory || localStorage.getItem('ai-assistant-current-directory') || '',
        onApprovalNeeded,
      );

      const checkpoint: MissionCheckpoint = {
        id: `cp-${Date.now()}`,
        timestamp: Date.now(),
        summary: result.reply.slice(0, 1200),
        toolsUsed: result.toolsUsed,
        artifactIds: result.artifactIds,
      };

      const latest = this.getById(id);
      if (latest) {
        if (nextMilestone) {
          latest.milestones = latest.milestones.map((ms) =>
            ms.id === nextMilestone.id ? { ...ms, done: true, completedAt: Date.now() } : ms,
          );
        }
        const allDone = latest.milestones.length > 0 && latest.milestones.every((ms) => ms.done);
        this.update(id, {
          milestones: latest.milestones,
          checkpoints: [checkpoint, ...latest.checkpoints].slice(0, 25),
          lastRunAt: Date.now(),
          status: allDone && latest.schedule === 'manual' ? 'completed' : latest.status,
          lastError: undefined,
        });
      }

      return checkpoint;
    } catch (e: any) {
      const message = e?.message || String(e);
      this.update(id, { status: 'error', lastError: message, lastRunAt: Date.now() });
      throw e;
    } finally {
      this.runningIds.delete(id);
      this.notify();
    }
  }

  async runDueMissions(): Promise<void> {
    const now = Date.now();
    for (const mission of this.missions) {
      if (isMissionDue(mission, now) && !this.runningIds.has(mission.id)) {
        try {
          await this.runMission(mission.id);
        } catch (err) {
          console.warn(`[missionStore] Scheduled mission "${mission.title}" failed:`, err);
        }
      }
    }
  }
}

export const missionStore = new MissionStore();

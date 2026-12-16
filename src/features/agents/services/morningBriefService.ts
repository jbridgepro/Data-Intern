/**
 * Proactive Morning Brief / Workspace Digest service (Claude Duet pattern).
 * Synthesizes pending approvals, active missions, recent artifacts, and automation runs.
 */

import { approvalStore } from './approvalStore';
import { missionStore } from './missionStore';
import { artifactStore } from './artifactStore';
import { aiConnectionService } from '../../ai-connections/aiConnectionService';
import { workflowManager } from '../../ai-assistant/utils/workflowManager';

const STORAGE_KEY = 'filepro-morning-brief-v1';

export interface MorningBrief {
  generatedAt: number;
  headline: string;
  summary: string;
  priorities: string[];
  stats: {
    needsYouApprovals: number;
    canWaitApprovals: number;
    activeMissions: number;
    recentArtifacts: number;
    recentAutomations: number;
  };
  generatedByAI: boolean;
}

export function loadCachedBrief(): MorningBrief | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as MorningBrief) : null;
  } catch {
    return null;
  }
}

export async function generateMorningBrief(): Promise<MorningBrief> {
  const allApprovals = approvalStore.getAll().filter((s) => s.status === 'pending');
  const needsYou = allApprovals.filter((s) => s.lane === 'needs-you');
  const canWait = allApprovals.filter((s) => s.lane === 'can-wait');
  const missions = missionStore.getAll();
  const activeMissions = missions.filter((m) => m.status === 'active');
  const artifacts = artifactStore.getAll().slice(0, 5);
  await workflowManager.initialize();
  const recentRuns = workflowManager.getExecutionHistory(5);

  const stats = {
    needsYouApprovals: needsYou.length,
    canWaitApprovals: canWait.length,
    activeMissions: activeMissions.length,
    recentArtifacts: artifacts.length,
    recentAutomations: recentRuns.length,
  };

  const fallbackPriorities: string[] = [];
  if (needsYou.length > 0) {
    fallbackPriorities.push(
      `Review ${needsYou.length} high-impact approval item${needsYou.length === 1 ? '' : 's'} in the Approval Inbox.`,
    );
  }
  if (canWait.length > 0) {
    fallbackPriorities.push(
      `${canWait.length} routine file change set${canWait.length === 1 ? '' : 's'} waiting for review.`,
    );
  }
  if (activeMissions.length > 0) {
    fallbackPriorities.push(
      `Track ${activeMissions.length} active persistent mission${activeMissions.length === 1 ? '' : 's'}: ${activeMissions.slice(0, 2).map((m) => m.title).join(', ')}.`,
    );
  }
  if (fallbackPriorities.length === 0) {
    fallbackPriorities.push(
      'Workspace is clear. Create a persistent Mission or ask Workspace Coordinator to audit a directory.',
    );
  }

  let brief: MorningBrief = {
    generatedAt: Date.now(),
    headline:
      needsYou.length > 0
        ? `${needsYou.length} item${needsYou.length === 1 ? '' : 's'} need your decision today`
        : 'Your workspace is on track',
    summary: `You have ${activeMissions.length} active mission(s), ${allApprovals.length} pending approval(s), and ${artifacts.length} recent artifact(s).`,
    priorities: fallbackPriorities,
    stats,
    generatedByAI: false,
  };

  const activeConnectionId = aiConnectionService.getActiveConnectionId();
  if (activeConnectionId) {
    try {
      const contextPayload = JSON.stringify(
        {
          stats,
          needsYou: needsYou.map((s) => ({ agent: s.agentName, summary: s.summary })),
          activeMissions: activeMissions.map((m) => ({
            title: m.title,
            nextMilestone: m.milestones.find((ms) => !ms.done)?.title ?? null,
            lastCheckpoint: m.checkpoints[0]?.summary?.slice(0, 160) ?? null,
          })),
          recentArtifacts: artifacts.map((a) => ({ title: a.title, bot: a.botName, kind: a.kind })),
          recentAutomations: recentRuns.map((r) => ({ name: r.workflowName, status: r.status })),
        },
        null,
        2,
      );

      const resp = await aiConnectionService.complete({
        connectionId: activeConnectionId,
        thinkingEffort: 'low',
        systemPrompt:
          'You are a proactive chief-of-staff AI (like Claude Duet). Return ONLY valid JSON: {"headline":"short 6-10 word title","summary":"2 concise sentences","priorities":["action 1","action 2","action 3"]}.',
        messages: [{ role: 'user', content: `Workspace snapshot:\n${contextPayload}` }],
        temperature: 0.3,
        maxTokens: 512,
      });

      const match = resp.content.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (typeof parsed.headline === 'string' && typeof parsed.summary === 'string') {
          brief = {
            ...brief,
            headline: parsed.headline,
            summary: parsed.summary,
            priorities: Array.isArray(parsed.priorities)
              ? parsed.priorities.slice(0, 4).map(String)
              : brief.priorities,
            generatedByAI: true,
          };
        }
      }
    } catch (e) {
      console.warn('[morningBriefService] Falling back to local brief:', e);
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(brief));
    } catch {
      // ignore
    }
  }

  return brief;
}

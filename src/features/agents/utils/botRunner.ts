/**
 * Agentic Bot runner combining OpenBot, ChatGPT Dots, Grok Bot, and Claude Duet patterns:
 * - Any configured BYOAI / subscription connection via `aiConnectionService`
 * - All 47+ tools in `toolsRegistry.ts` + Automations
 * - Unified Workspace & Bot Memory + Pinned Project Context Containers
 * - Multi-Bot Delegation (`list_bots`, `delegate_to_bot`, max depth = 2)
 * - Versioned Artifact publishing (`publish_artifact`) & Memory saving (`save_memory`)
 * - Live telemetry & instant Halt via `botActivityBus`
 * - Per-Bot interactive tool approval grants (`allow` | `ask` | `deny`)
 */

import type { AgentConfig, AgentLog, BotApprovalRequest, ToolGrantDecision } from '../types';
import { aiConnectionService } from '../../ai-connections/aiConnectionService';
import type { ProxyMessage, ProxyToolDef } from '../../ai-connections/types';
import { getAllTools, executeTool } from '../../ai-assistant/utils/toolsRegistry';
import { toolPermissionManager } from '../../ai-assistant/utils/toolPermissions';
import { loadSavedAISettings } from '../../ai-assistant/hooks/useAIFileAssistant';
import {
  botMemoryStore,
  loadContextContainerSnippets,
  type MemoryCategory,
  type MemoryScope,
} from '../services/botMemoryStore';
import { artifactStore, type ArtifactKind } from '../services/artifactStore';
import { botActivityBus } from '../services/botActivityBus';

const AUTOMATION_TOOL_NAMES = new Set([
  'list_workflows',
  'create_workflow',
  'run_workflow',
  'get_workflow_templates',
]);

export const MAX_DELEGATION_DEPTH = 2;

export type ApprovalDecision = 'allow-once' | 'always-allow' | 'deny';

export interface BotRunOptions {
  bot: AgentConfig;
  prompt: string;
  currentDirectory: string;
  maxTurns?: number;
  depth?: number;
  missionId?: string;
  availableBots?: AgentConfig[];
  onLog?: (log: AgentLog) => void;
  onApprovalNeeded?: (request: BotApprovalRequest) => Promise<ApprovalDecision>;
  onGrantUpdated?: (toolName: string, decision: ToolGrantDecision) => void;
}

export interface BotRunResult {
  reply: string;
  toolsUsed: string[];
  turns: number;
  artifactIds: string[];
  delegatedBots: string[];
}

export function resolveToolGrant(
  bot: AgentConfig,
  toolName: string,
): { decision: ToolGrantDecision; reason: string } {
  const override = bot.toolGrants?.[toolName];
  if (override) {
    return {
      decision: override,
      reason: `Bot policy for "${bot.name}" sets ${toolName} to ${override}.`,
    };
  }

  const perm = toolPermissionManager.checkPermission(toolName);
  if (!perm.allowed) {
    return { decision: 'deny', reason: perm.reason };
  }
  if (perm.requiresConfirmation) {
    return { decision: 'ask', reason: perm.reason };
  }
  return { decision: 'allow', reason: perm.reason };
}

function buildMetaTools(canDelegate: boolean): ProxyToolDef[] {
  const tools: ProxyToolDef[] = [
    {
      name: 'publish_artifact',
      description:
        'Publish or update a versioned Artifact (markdown report, plan, json, csv, sql, or code) visible in the Bot Command Center.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short descriptive title of the artifact' },
          kind: {
            type: 'string',
            enum: ['markdown', 'json', 'csv', 'sql', 'code', 'plan'],
            description: 'Artifact format',
          },
          content: { type: 'string', description: 'Full artifact body' },
          summary: { type: 'string', description: 'Optional version change summary' },
          artifactId: { type: 'string', description: 'Existing artifact ID to append a new version' },
        },
        required: ['title', 'kind', 'content'],
      },
    },
    {
      name: 'save_memory',
      description:
        'Save a durable preference, rule, or project fact to Workspace or Bot Memory so it persists across future sessions.',
      inputSchema: {
        type: 'object',
        properties: {
          scope: { type: 'string', enum: ['workspace', 'bot'] },
          category: { type: 'string', enum: ['preference', 'rule', 'fact', 'project'] },
          content: { type: 'string', description: 'Concise rule or fact to remember' },
          pinned: { type: 'boolean' },
        },
        required: ['scope', 'category', 'content'],
      },
    },
  ];

  if (canDelegate) {
    tools.push(
      {
        name: 'list_bots',
        description: 'List all available specialist Bots in the workspace that you can delegate tasks to.',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'delegate_to_bot',
        description:
          'Delegate a focused subtask to another specialist Bot and receive its summary and published artifact IDs.',
        inputSchema: {
          type: 'object',
          properties: {
            botId: { type: 'string', description: 'ID or exact name of the target Bot' },
            task: { type: 'string', description: 'Clear task description for the specialist Bot' },
            targetDirectory: { type: 'string', description: 'Optional directory override' },
          },
          required: ['botId', 'task'],
        },
      },
    );
  }

  return tools;
}

export async function runBotWithTools(options: BotRunOptions): Promise<BotRunResult> {
  const {
    bot,
    prompt,
    currentDirectory,
    maxTurns = 8,
    depth = 0,
    missionId,
    availableBots = [],
    onLog,
    onApprovalNeeded,
    onGrantUpdated,
  } = options;

  const connectionId = bot.aiConnectionId || aiConnectionService.getActiveConnectionId();
  if (!connectionId) {
    throw new Error(
      `No AI connection is configured for "${bot.name}". Connect an AI provider in Settings → Your AI.`,
    );
  }

  const runId = botActivityBus.startRun(bot.id, bot.name, missionId);

  try {
    const settings = loadSavedAISettings();
    if (settings.toolPermissions) {
      toolPermissionManager.updateSettings(settings.toolPermissions);
    }

    const allTools = await getAllTools(settings);
    const allowedTools = allTools.filter((t) => {
      if (bot.allowAutomations === false && AUTOMATION_TOOL_NAMES.has(t.name)) {
        return false;
      }
      return resolveToolGrant(bot, t.name).decision !== 'deny';
    });

    const canDelegateHere = Boolean(bot.canDelegate) && depth < MAX_DELEGATION_DEPTH;
    const metaTools = buildMetaTools(canDelegateHere);

    const proxyTools: ProxyToolDef[] = [
      ...metaTools,
      ...allowedTools.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.input_schema,
      })),
    ];

    const memoryBlock =
      bot.memoryEnabled !== false ? botMemoryStore.buildMemoryPromptBlock(bot.id) : '';
    const contextBlock = await loadContextContainerSnippets(bot.contextPaths);

    const systemParts = [
      `You are "${bot.name}", an autonomous workspace Bot in ProjectFile Pro.`,
      bot.description ? `Role: ${bot.description}` : '',
      bot.standingInstructions ? `Standing instructions:\n${bot.standingInstructions}` : '',
      memoryBlock,
      contextBlock,
      `Current working directory: ${currentDirectory || '(none selected)'}`,
      'Use the provided tools, automations, artifacts, and memory to accomplish the request accurately. Summarize results clearly.',
    ].filter(Boolean);

    const messages: ProxyMessage[] = [{ role: 'user', content: prompt }];
    const toolsUsed: string[] = [];
    const artifactIds: string[] = [];
    const delegatedBots: string[] = [];
    let turns = 0;

    while (turns < maxTurns) {
      if (botActivityBus.isHalted(runId)) {
        botActivityBus.endRun(runId, 'halted', `${bot.name} halted before turn ${turns + 1}`);
        return {
          reply: `${bot.name} was halted by the user.`,
          toolsUsed,
          turns,
          artifactIds,
          delegatedBots,
        };
      }

      turns += 1;
      botActivityBus.emit({
        runId,
        botId: bot.id,
        botName: bot.name,
        kind: 'turn',
        message: `Turn ${turns}`,
      });

      const response = await aiConnectionService.complete({
        connectionId,
        model: bot.model || undefined,
        thinkingEffort: bot.thinkingEffort || aiConnectionService.getThinkingEffort(),
        systemPrompt: systemParts.join('\n\n'),
        messages,
        tools: proxyTools,
        temperature: 0.3,
        maxTokens: 4096,
      });

      if (!response.toolCalls || response.toolCalls.length === 0) {
        botActivityBus.endRun(runId, 'completed', `${bot.name} completed in ${turns} turn(s)`);
        return {
          reply: response.content || 'Done.',
          toolsUsed,
          turns,
          artifactIds,
          delegatedBots,
        };
      }

      messages.push({
        role: 'assistant',
        content: response.content || '',
        toolCalls: response.toolCalls,
      });

      let delegationsThisTurn = 0;

      for (const tc of response.toolCalls) {
        if (botActivityBus.isHalted(runId)) {
          botActivityBus.endRun(runId, 'halted', `${bot.name} halted during tool execution`);
          return {
            reply: `${bot.name} was halted by the user.`,
            toolsUsed,
            turns,
            artifactIds,
            delegatedBots,
          };
        }

        // --- Built-in Bot Meta-Tools ---
        if (tc.name === 'list_bots') {
          const roster = availableBots
            .filter((b) => b.id !== bot.id)
            .map((b) => ({
              id: b.id,
              name: b.name,
              description: b.description,
              allowAutomations: b.allowAutomations !== false,
            }));
          toolsUsed.push('list_bots');
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: JSON.stringify({ success: true, bots: roster }),
          });
          continue;
        }

        if (tc.name === 'publish_artifact') {
          const art = artifactStore.publish({
            artifactId: typeof tc.input.artifactId === 'string' ? tc.input.artifactId : undefined,
            title: String(tc.input.title || 'Bot Artifact'),
            kind: (tc.input.kind as ArtifactKind) || 'markdown',
            content: String(tc.input.content || ''),
            summary: typeof tc.input.summary === 'string' ? tc.input.summary : undefined,
            botId: bot.id,
            botName: bot.name,
            missionId,
          });
          artifactIds.push(art.id);
          toolsUsed.push('publish_artifact');
          botActivityBus.emit({
            runId,
            botId: bot.id,
            botName: bot.name,
            kind: 'artifact-created',
            message: `Published artifact "${art.title}" (v${art.versions.length})`,
          });
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: JSON.stringify({
              success: true,
              artifactId: art.id,
              version: art.versions.length,
            }),
          });
          continue;
        }

        if (tc.name === 'save_memory') {
          const item = botMemoryStore.add({
            scope: (tc.input.scope as MemoryScope) || 'workspace',
            botId: bot.id,
            category: (tc.input.category as MemoryCategory) || 'fact',
            content: String(tc.input.content || ''),
            pinned: Boolean(tc.input.pinned),
          });
          toolsUsed.push('save_memory');
          botActivityBus.emit({
            runId,
            botId: bot.id,
            botName: bot.name,
            kind: 'memory-saved',
            message: `Saved ${item.scope} memory (${item.category})`,
            detail: item.content,
          });
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: JSON.stringify({ success: true, memoryId: item.id }),
          });
          continue;
        }

        if (tc.name === 'delegate_to_bot') {
          if (!canDelegateHere || delegationsThisTurn >= 3) {
            messages.push({
              role: 'tool',
              toolCallId: tc.id,
              content: JSON.stringify({
                success: false,
                error: 'Delegation limit reached for this turn or depth.',
              }),
            });
            continue;
          }
          const targetKey = String(tc.input.botId || '').toLowerCase();
          const target = availableBots.find(
            (b) =>
              b.id !== bot.id &&
              (b.id.toLowerCase() === targetKey || b.name.toLowerCase() === targetKey),
          );
          if (!target) {
            messages.push({
              role: 'tool',
              toolCallId: tc.id,
              content: JSON.stringify({
                success: false,
                error: `Bot "${tc.input.botId}" not found. Call list_bots first.`,
              }),
            });
            continue;
          }

          delegationsThisTurn += 1;
          delegatedBots.push(target.name);
          toolsUsed.push(`delegate:${target.name}`);
          botActivityBus.emit({
            runId,
            botId: bot.id,
            botName: bot.name,
            kind: 'delegation',
            message: `Delegated task to ${target.name}`,
            detail: String(tc.input.task || ''),
          });

          try {
            const subResult = await runBotWithTools({
              bot: target,
              prompt: String(tc.input.task || ''),
              currentDirectory:
                typeof tc.input.targetDirectory === 'string' && tc.input.targetDirectory.trim()
                  ? tc.input.targetDirectory
                  : currentDirectory,
              depth: depth + 1,
              maxTurns: 5,
              missionId,
              availableBots,
              onLog,
              onApprovalNeeded,
              onGrantUpdated,
            });
            artifactIds.push(...subResult.artifactIds);
            messages.push({
              role: 'tool',
              toolCallId: tc.id,
              content: JSON.stringify({
                success: true,
                botName: target.name,
                reply: subResult.reply,
                toolsUsed: subResult.toolsUsed,
                artifactIds: subResult.artifactIds,
              }),
            });
          } catch (subErr: any) {
            messages.push({
              role: 'tool',
              toolCallId: tc.id,
              content: JSON.stringify({
                success: false,
                error: subErr?.message || String(subErr),
              }),
            });
          }
          continue;
        }

        // --- Standard Workspace & Automation Tools ---
        const grant = resolveToolGrant(bot, tc.name);
        let approved = grant.decision === 'allow';

        if (grant.decision === 'ask') {
          botActivityBus.emit({
            runId,
            botId: bot.id,
            botName: bot.name,
            kind: 'approval-needed',
            message: `Waiting for approval to run ${tc.name}`,
          });
          if (!onApprovalNeeded) {
            approved = false;
          } else {
            const decision = await onApprovalNeeded({
              id: `apr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              botId: bot.id,
              botName: bot.name,
              toolName: tc.name,
              args: tc.input,
              reason: grant.reason,
              timestamp: Date.now(),
            });
            if (decision === 'always-allow') {
              onGrantUpdated?.(tc.name, 'allow');
              approved = true;
            } else {
              approved = decision === 'allow-once';
            }
          }
        }

        if (!approved) {
          onLog?.({
            timestamp: new Date(),
            level: 'warning',
            message: `Skipped ${tc.name}: approval denied`,
          });
          messages.push({
            role: 'tool',
            toolCallId: tc.id,
            content: JSON.stringify({
              success: false,
              error: `User denied execution of tool "${tc.name}".`,
            }),
          });
          continue;
        }

        botActivityBus.emit({
          runId,
          botId: bot.id,
          botName: bot.name,
          kind: 'tool-call',
          message: `Running ${tc.name}`,
          detail: JSON.stringify(tc.input).slice(0, 160),
        });
        onLog?.({
          timestamp: new Date(),
          level: 'info',
          message: `Running tool: ${tc.name}`,
          data: tc.input,
        });

        const result = await executeTool(tc.name, tc.input, {
          currentDirectory,
          settings,
        });
        toolsUsed.push(tc.name);

        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          content: JSON.stringify(result),
        });
      }
    }

    botActivityBus.endRun(runId, 'completed', `${bot.name} reached max turns (${maxTurns})`);
    return {
      reply: 'Reached maximum tool turns for this Bot run.',
      toolsUsed,
      turns,
      artifactIds,
      delegatedBots,
    };
  } catch (err: any) {
    botActivityBus.endRun(runId, 'error', err?.message || String(err));
    throw err;
  }
}

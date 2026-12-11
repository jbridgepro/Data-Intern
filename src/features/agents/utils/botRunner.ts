/**
 * Agentic Bot runner that connects durable Bot profiles to:
 * - Any configured BYOAI / subscription connection via `aiConnectionService`
 * - All 47+ tools in `toolsRegistry.ts`
 * - Automations (`list_workflows`, `create_workflow`, `run_workflow`)
 * - Per-Bot interactive tool approval grants (`allow` | `ask` | `deny`)
 */

import type { AgentConfig, AgentLog, BotApprovalRequest, ToolGrantDecision } from '../types';
import { aiConnectionService } from '../../ai-connections/aiConnectionService';
import type { ProxyMessage, ProxyToolDef } from '../../ai-connections/types';
import { getAllTools, executeTool } from '../../ai-assistant/utils/toolsRegistry';
import { toolPermissionManager } from '../../ai-assistant/utils/toolPermissions';
import { loadSavedAISettings } from '../../ai-assistant/hooks/useAIFileAssistant';

const AUTOMATION_TOOL_NAMES = new Set([
  'list_workflows',
  'create_workflow',
  'run_workflow',
  'get_workflow_templates',
]);

export type ApprovalDecision = 'allow-once' | 'always-allow' | 'deny';

export interface BotRunOptions {
  bot: AgentConfig;
  prompt: string;
  currentDirectory: string;
  maxTurns?: number;
  onLog?: (log: AgentLog) => void;
  onApprovalNeeded?: (request: BotApprovalRequest) => Promise<ApprovalDecision>;
  onGrantUpdated?: (toolName: string, decision: ToolGrantDecision) => void;
}

export interface BotRunResult {
  reply: string;
  toolsUsed: string[];
  turns: number;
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

export async function runBotWithTools(options: BotRunOptions): Promise<BotRunResult> {
  const {
    bot,
    prompt,
    currentDirectory,
    maxTurns = 8,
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

  const proxyTools: ProxyToolDef[] = allowedTools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.input_schema,
  }));

  const systemParts = [
    `You are "${bot.name}", an autonomous workspace Bot in ProjectFile Pro.`,
    bot.description ? `Role: ${bot.description}` : '',
    bot.standingInstructions ? `Standing instructions:\n${bot.standingInstructions}` : '',
    `Current working directory: ${currentDirectory || '(none selected)'}`,
    'Use the provided tools and automation workflows to accomplish the user request accurately. Summarize results clearly.',
  ].filter(Boolean);

  const messages: ProxyMessage[] = [{ role: 'user', content: prompt }];
  const toolsUsed: string[] = [];
  let turns = 0;

  while (turns < maxTurns) {
    turns += 1;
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
      return {
        reply: response.content || 'Done.',
        toolsUsed,
        turns,
      };
    }

    messages.push({
      role: 'assistant',
      content: response.content || '',
      toolCalls: response.toolCalls,
    });

    for (const tc of response.toolCalls) {
      const grant = resolveToolGrant(bot, tc.name);
      let approved = grant.decision === 'allow';

      if (grant.decision === 'ask') {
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

  return {
    reply: 'Reached maximum tool turns for this Bot run.',
    toolsUsed,
    turns,
  };
}

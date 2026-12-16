/**
 * File: src/features/ai-assistant/components/AssistantHubView.tsx
 *
 * Upgraded AI Assistant Hub view with live BYOAI & Settings model connectivity,
 * Thinking Effort switcher, Bot Command Center & Automations shortcuts,
 * specialist Bot roster, and recent chats.
 */

import React, { useEffect, useState } from "react";
import {
  Bot,
  CheckCircle2,
  MessageSquare,
  MessageSquarePlus,
  Settings2,
  ShieldAlert,
  Sparkles,
  Workflow,
  ArrowRight,
  Cpu,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { aiConnectionService } from "../../ai-connections/aiConnectionService";
import type { AiConnectionSummary, ThinkingEffort } from "../../ai-connections/types";
import { loadSavedAISettings } from "../hooks/useAIFileAssistant";
import { checkProviderConfiguration } from "../utils/providerStatus";
import { useAgentManager } from "../../agents/hooks/useAgentManager";
import { useAgentSelection } from "../../agents/contexts/AgentSelectionContext";

interface AssistantHubViewProps {
  onNewChat: () => void;
  recentChats: { id: string; name: string }[];
  onOpenChat: (id: string) => void;
}

export const AssistantHubView: React.FC<AssistantHubViewProps> = ({
  onNewChat,
  recentChats,
  onOpenChat,
}) => {
  const { agents } = useAgentManager();
  const { selectAgent } = useAgentSelection();
  const [connections, setConnections] = useState<AiConnectionSummary[]>(() =>
    aiConnectionService.getCachedConnections(),
  );
  const [activeConnId, setActiveConnId] = useState<string | null>(() =>
    aiConnectionService.getActiveConnectionId(),
  );
  const [effort, setEffort] = useState<ThinkingEffort>(() =>
    aiConnectionService.getThinkingEffort(),
  );
  const [legacySettings, setLegacySettings] = useState(() => loadSavedAISettings());

  useEffect(() => {
    void aiConnectionService.initialize(loadSavedAISettings());
    const unsub = aiConnectionService.subscribe((list) => {
      setConnections(list);
      setActiveConnId(aiConnectionService.getActiveConnectionId());
      setEffort(aiConnectionService.getThinkingEffort());
    });
    const onSettings = () => setLegacySettings(loadSavedAISettings());
    window.addEventListener("filepro:ai-settings-changed", onSettings);
    return () => {
      unsub();
      window.removeEventListener("filepro:ai-settings-changed", onSettings);
    };
  }, []);

  const activeConn =
    connections.find((c) => c.id === activeConnId) ?? connections[0] ?? null;
  const legacyStatus = checkProviderConfiguration(legacySettings);
  const isConnected = Boolean(activeConn) || legacyStatus.isConfigured;

  const navigate = (tab: string, section?: string) => {
    window.dispatchEvent(
      new CustomEvent("filepro:navigate", { detail: { tab, section } }),
    );
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-background text-foreground p-6 sm:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Hero Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-border bg-primary/10 text-primary">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">
                AI Workspace
              </h1>
              <p className="text-sm text-muted-foreground">
                Chat with your files, delegate to specialist Bots, or run autonomous workflows.
              </p>
            </div>
          </div>
          <Button onClick={onNewChat} className="gap-2 shrink-0">
            <MessageSquarePlus className="h-4 w-4" />
            New Chat
          </Button>
        </div>

        {/* Live BYOAI & Settings Connection Bar */}
        <Card className="border-border bg-card text-card-foreground">
          <CardContent className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              {isConnected ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    {activeConn
                      ? activeConn.name
                      : legacyStatus.isConfigured
                        ? `${legacySettings.provider} (Settings)`
                        : "No AI Provider Connected"}
                  </span>
                  {activeConn && (
                    <Badge variant="secondary" className="text-[11px]">
                      {activeConn.loginKind === "plan" ? "Subscription" : activeConn.provider}
                    </Badge>
                  )}
                  <Badge variant={isConnected ? "outline" : "destructive"} className="text-[11px]">
                    {isConnected
                      ? activeConn?.defaultModel ||
                        legacySettings.ollamaModel ||
                        legacySettings.model
                      : "Setup Required"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {activeConn
                    ? "Connected via Rust BYOAI Vault · All chats, Bots, and Automations use this model."
                    : legacyStatus.isConfigured
                      ? "Connected via AI Settings. Add a ChatGPT or Claude subscription in Settings → Your AI."
                      : "Sign in with ChatGPT/Claude or connect Gemini, xAI, OpenRouter, or Ollama in Settings."}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {connections.length > 0 && (
                <select
                  aria-label="Switch AI Connection"
                  value={activeConn?.id ?? ""}
                  onChange={(e) => {
                    const id = e.target.value || null;
                    aiConnectionService.setActiveConnectionId(id);
                    setActiveConnId(id);
                  }}
                  className="h-8 rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                >
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.defaultModel})
                    </option>
                  ))}
                </select>
              )}

              <div className="inline-flex items-center rounded-md border border-border bg-background p-0.5">
                <Cpu className="h-3.5 w-3.5 text-muted-foreground mx-1.5" />
                {(["low", "medium", "high"] as ThinkingEffort[]).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => {
                      aiConnectionService.setThinkingEffort(level);
                      setEffort(level);
                    }}
                    className={cn(
                      "rounded px-2 py-1 text-[11px] font-medium capitalize transition-colors",
                      effort === level
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {level}
                  </button>
                ))}
              </div>

              <Button
                size="sm"
                variant="outline"
                onClick={() => navigate("settings", "ai-assistant")}
                className="gap-1.5"
              >
                <Settings2 className="h-3.5 w-3.5" />
                {isConnected ? "AI Settings" : "Connect AI"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Quick-Start Workspace Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={onNewChat}
            className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/60 hover:bg-muted/30"
          >
            <div className="flex items-center justify-between">
              <MessageSquarePlus className="h-5 w-5 text-primary" />
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </div>
            <div className="mt-3">
              <div className="text-sm font-semibold text-foreground">New Assistant Chat</div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Analyze folders, organize files, run tools with full context.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("bot-command-center")}
            className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/60 hover:bg-muted/30"
          >
            <div className="flex items-center justify-between">
              <Bot className="h-5 w-5 text-primary" />
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </div>
            <div className="mt-3">
              <div className="text-sm font-semibold text-foreground">Bot Command Center</div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Morning Brief, Persistent Missions, Multi-Bot Activity & Artifacts.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => navigate("automations")}
            className="group flex flex-col justify-between rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/60 hover:bg-muted/30"
          >
            <div className="flex items-center justify-between">
              <Workflow className="h-5 w-5 text-primary" />
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            </div>
            <div className="mt-3">
              <div className="text-sm font-semibold text-foreground">Automations</div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Schedule recurring jobs or watch folders automatically.
              </p>
            </div>
          </button>
        </div>

        {/* Specialist Bots & Recent Chats */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Specialist Bots
            </h3>
            <div className="space-y-2">
              {agents.slice(0, 5).map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    selectAgent(bot.id);
                    onNewChat();
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-foreground truncate">
                        {bot.name}
                      </span>
                      {bot.canDelegate && (
                        <Badge variant="secondary" className="text-[10px]">
                          Manager
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {bot.description}
                    </p>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Recent Chats
            </h3>
            {recentChats.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-4 text-xs text-muted-foreground">
                No recent chats yet. Start a new chat to analyze or organize a folder.
              </div>
            ) : (
              <ul className="space-y-2">
                {recentChats.map((chat) => (
                  <li key={chat.id}>
                    <button
                      type="button"
                      onClick={() => onOpenChat(chat.id)}
                      className="flex w-full items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
                    >
                      <MessageSquare className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <span className="truncate text-sm font-medium text-foreground">
                        {chat.name}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

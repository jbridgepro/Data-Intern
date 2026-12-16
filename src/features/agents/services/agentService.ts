/**
 * File: src/features/agents/services/agentService.ts
 * 
 * Agent service that provides programmatic access to agent management.
 * This service can be used by both React components and AI Assistant tools.
 */

import type {
  AgentConfig,
  AgentState,
  AgentLog,
  AgentTrigger,
  BotApprovalRequest,
  ToolGrantDecision,
} from '../types';
import { DEFAULT_AGENTS } from '../agentRegistry';
import { getAgentExecutor } from '../utils/agentExecutors';
import type { AgentExecutionContext } from '../utils/agentExecutors';
import { approvalStore } from './approvalStore';
import { runBotWithTools, type ApprovalDecision, type BotRunResult } from '../utils/botRunner';

/**
 * Global agent storage (simplified for service layer).
 * In a real implementation, this would be managed by a state management system.
 */
class AgentService {
  private agents: Map<string, AgentConfig> = new Map();
  private agentStates: Map<string, AgentState> = new Map();
  private agentStopFlags: Map<string, boolean> = new Map();
  private agentPauseFlags: Map<string, boolean> = new Map();
  private agentExecutions: Map<string, Promise<void>> = new Map();
  private listeners: Set<(agents: AgentConfig[], states: AgentState[]) => void> = new Set();

  constructor() {
    // Initialize with default agents
    this.loadAgents();
  }

  /**
   * Loads agents from localStorage.
   */
  private loadAgents() {
    const saved = localStorage.getItem('filepro-agents');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        parsed.forEach((agent: AgentConfig) => {
          this.agents.set(agent.id, agent);
        });

        // Ensure new default agents are added
        this.ensureDefaultAgents();
      } catch {
        this.initializeDefaultAgents();
      }
    } else {
      this.initializeDefaultAgents();
    }
  }

  /**
   * Initializes default agents.
   */
  private initializeDefaultAgents() {
    DEFAULT_AGENTS.forEach((agent, index) => {
      const agentConfig: AgentConfig = {
        ...agent,
        id: `agent-${index}`,
      };
      this.agents.set(agentConfig.id, agentConfig);
    });
    this.saveAgents();
  }

  /**
   * Ensures all default agents exist in the list.
   */
  private ensureDefaultAgents() {
    let changed = false;

    DEFAULT_AGENTS.forEach((defaultAgent) => {
      // Check if an agent of this type already exists
      const exists = Array.from(this.agents.values()).some(a => a.type === defaultAgent.type);

      if (!exists) {
        // Add the missing agent
        const newId = `agent-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const newAgent: AgentConfig = {
          ...defaultAgent,
          id: newId,
        };
        this.agents.set(newId, newAgent);
        changed = true;
      }
    });

    if (changed) {
      this.saveAgents();
    }
  }

  /**
   * Saves agents to localStorage.
   */
  private saveAgents() {
    const agentsArray = Array.from(this.agents.values());
    localStorage.setItem('filepro-agents', JSON.stringify(agentsArray));
    this.notifyListeners();
  }

  /**
   * Notifies all listeners of state changes.
   */
  private notifyListeners() {
    const agents = Array.from(this.agents.values());
    const states = Array.from(this.agentStates.values());
    this.listeners.forEach(listener => listener(agents, states));
  }

  /**
   * Subscribes to agent state changes.
   */
  subscribe(listener: (agents: AgentConfig[], states: AgentState[]) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Gets all agents.
   */
  getAgents(): AgentConfig[] {
    return Array.from(this.agents.values());
  }

  /**
   * Gets an agent by ID.
   */
  getAgent(id: string): AgentConfig | undefined {
    return this.agents.get(id);
  }

  /**
   * Gets agent state by ID.
   */
  getAgentState(id: string): AgentState | undefined {
    return this.agentStates.get(id);
  }

  /**
   * Gets all agent states.
   */
  getAgentStates(): AgentState[] {
    return Array.from(this.agentStates.values());
  }

  /**
   * Updates an agent configuration.
   */
  updateAgent(id: string, updates: Partial<AgentConfig>) {
    const agent = this.agents.get(id);
    if (!agent) return;

    const updated = { ...agent, ...updates };
    this.agents.set(id, updated);
    this.saveAgents();
  }

  /**
   * Adds a new agent.
   */
  addAgent(agent: AgentConfig) {
    this.agents.set(agent.id, agent);
    this.saveAgents();
  }

  /**
   * Deletes an agent.
   */
  deleteAgent(id: string) {
    console.log('AgentService: Deleting agent', id);
    // Stop if running
    this.stopAgent(id);

    // Remove from maps
    this.agents.delete(id);
    this.agentStates.delete(id);
    this.agentStopFlags.delete(id);
    this.agentPauseFlags.delete(id);

    // Save
    this.saveAgents();
  }

  /**
   * Starts an agent.
   */
  async startAgent(id: string, trigger: AgentTrigger = 'manual'): Promise<void> {
    const agent = this.agents.get(id);
    if (!agent || !agent.enabled) {
      throw new Error('Agent not found or not enabled');
    }

    // Check if already running
    const existingState = this.agentStates.get(id);
    if (existingState?.status === 'running') {
      return;
    }

    // Reset flags
    this.agentStopFlags.set(id, false);
    this.agentPauseFlags.set(id, false);

    // Initialize state
    const initialState: AgentState = {
      id,
      status: 'running',
      progress: {
        current: 0,
        total: 100,
        percentage: 0,
        stage: 'Initializing...',
      },
      startedAt: new Date(),
      logs: trigger === 'manual' ? [] : [{
        timestamp: new Date(),
        level: 'info',
        message: trigger === 'on-change' ? 'Started because watched files changed' : `Started by ${trigger}`,
      }],
      trigger,
    };

    this.agentStates.set(id, initialState);
    this.notifyListeners();

    // Create execution context
    const context: AgentExecutionContext = {
      onProgress: (progress: number, stage: string) => {
        const state = this.agentStates.get(id);
        if (!state) return;

        this.agentStates.set(id, {
          ...state,
          progress: {
            current: progress,
            total: 100,
            percentage: progress,
            stage,
          },
        });
        this.notifyListeners();
      },
      onLog: (log) => {
        const state = this.agentStates.get(id);
        if (!state) return;

        this.agentStates.set(id, {
          ...state,
          logs: [...state.logs, log].slice(-50),
        });
        this.notifyListeners();
      },
      onError: (error: string) => {
        const state = this.agentStates.get(id);
        if (!state) return;

        this.agentStates.set(id, {
          ...state,
          status: 'error',
          error,
          logs: [
            ...state.logs,
            {
              timestamp: new Date(),
              level: 'error',
              message: error,
            } as AgentLog,
          ].slice(-50),
        });
        this.notifyListeners();
      },
      shouldStop: () => this.agentStopFlags.get(id) === true,
      shouldPause: () => this.agentPauseFlags.get(id) === true,
    };

    // Execute agent
    const executionPromise = (async () => {
      try {
        const executor = getAgentExecutor(agent.type);
        const { proposal, ...results } = await executor(agent, context);

        if (this.agentStopFlags.get(id)) {
          const state = this.agentStates.get(id);
          if (state) {
            this.agentStates.set(id, {
              ...state,
              status: 'stopped',
              progress: { ...state.progress, stage: 'Stopped' },
            });
            this.notifyListeners();
          }
          return;
        }

        // Drafted changes go to the Approval Inbox instead of being applied here.
        let approvalMessage: string | null = null;
        if (proposal && proposal.changes.length > 0) {
          const changeSet = await approvalStore.submit(this.agents.get(id) || agent, proposal, trigger);
          if (changeSet) {
            results.changeSetId = changeSet.id;
            results.pendingChanges = changeSet.status === 'pending' ? changeSet.changes.length : 0;
            approvalMessage = changeSet.status === 'pending'
              ? `${changeSet.changes.length} change(s) waiting in the Approval Inbox (${changeSet.lane === 'needs-you' ? 'needs you' : 'can wait'})`
              : `Applied ${changeSet.appliedChangeIds?.length || 0} low-risk change(s) automatically`;
          }
        }

        // Mark as completed
        const state = this.agentStates.get(id);
        if (state) {
          this.agentStates.set(id, {
            ...state,
            status: 'completed',
            progress: {
              current: 100,
              total: 100,
              percentage: 100,
              stage: 'Completed',
            },
            completedAt: new Date(),
            results,
            logs: [
              ...state.logs,
              {
                timestamp: new Date(),
                level: 'success',
                message: approvalMessage || 'Agent completed successfully',
              } as AgentLog,
            ].slice(-50),
          });
          this.notifyListeners();
        }
      } catch (error: any) {
        const state = this.agentStates.get(id);
        if (state) {
          this.agentStates.set(id, {
            ...state,
            status: 'error',
            error: error.message || 'Agent execution failed',
            logs: [
              ...state.logs,
              {
                timestamp: new Date(),
                level: 'error',
                message: error.message || 'Agent execution failed',
              } as AgentLog,
            ].slice(-50),
          });
          this.notifyListeners();
        }
      } finally {
        this.agentExecutions.delete(id);
      }
    })();

    this.agentExecutions.set(id, executionPromise);
  }

  /**
   * Waits for an agent's current run to finish (resolves at once if idle).
   */
  async waitForAgent(id: string): Promise<void> {
    await this.agentExecutions.get(id);
  }

  /**
   * Whether an agent is currently running or paused.
   */
  isAgentBusy(id: string): boolean {
    const status = this.agentStates.get(id)?.status;
    return status === 'running' || status === 'paused';
  }

  /**
   * Stops an agent.
   */
  stopAgent(id: string) {
    this.agentStopFlags.set(id, true);
    this.agentPauseFlags.set(id, false);

    const state = this.agentStates.get(id);
    if (state) {
      this.agentStates.set(id, {
        ...state,
        status: 'stopped',
        progress: {
          ...state.progress,
          stage: 'Stopped',
        },
        logs: [
          ...state.logs,
          {
            timestamp: new Date(),
            level: 'warning',
            message: 'Agent stopped by user',
          } as AgentLog,
        ].slice(-50),
      });
      this.notifyListeners();
    }
  }

  /**
   * Pauses an agent.
   */
  pauseAgent(id: string) {
    this.agentPauseFlags.set(id, true);

    const state = this.agentStates.get(id);
    if (state) {
      this.agentStates.set(id, {
        ...state,
        status: 'paused',
        progress: {
          ...state.progress,
          stage: 'Paused',
        },
        logs: [
          ...state.logs,
          {
            timestamp: new Date(),
            level: 'info',
            message: 'Agent paused',
          } as AgentLog,
        ].slice(-50),
      });
      this.notifyListeners();
    }
  }

  /**
   * Resumes a paused agent.
   */
  resumeAgent(id: string) {
    this.agentPauseFlags.set(id, false);

    const state = this.agentStates.get(id);
    if (state && state.status === 'paused') {
      this.agentStates.set(id, {
        ...state,
        status: 'running',
        progress: {
          ...state.progress,
          stage: state.progress.stage || 'Resuming...',
        },
        logs: [
          ...state.logs,
          {
            timestamp: new Date(),
            level: 'info',
            message: 'Agent resumed',
          } as AgentLog,
        ].slice(-50),
      });
      this.notifyListeners();
    }
  }

  /**
   * Clears an agent's execution state.
   * Removes stored state/logs and resets stop/pause flags.
   */
  clearAgentState(id: string) {
    this.agentStates.delete(id);
    this.agentStopFlags.delete(id);
    this.agentPauseFlags.delete(id);
    this.agentExecutions.delete(id);
    this.notifyListeners();
  }

  /**
   * Toggles an agent's enabled state.
   */
  toggleAgent(id: string) {
    const agent = this.agents.get(id);
    if (!agent) return;

    const newEnabled = !agent.enabled;
    if (!newEnabled) {
      this.stopAgent(id);
    }

    this.agents.set(id, { ...agent, enabled: newEnabled });
    this.saveAgents();
  }

  /**
   * Gets running agents.
   */
  getRunningAgents(): AgentState[] {
    return Array.from(this.agentStates.values()).filter(
      state => state.status === 'running' || state.status === 'paused'
    );
  }

  /**
   * Creates a custom durable Bot profile.
   */
  createCustomBot(
    input: Pick<AgentConfig, 'name' | 'description'> & Partial<AgentConfig>,
  ): AgentConfig {
    const id = `bot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const bot: AgentConfig = {
      id,
      type: input.type || 'task-agent',
      name: input.name,
      description: input.description,
      enabled: true,
      allowAutomations: input.allowAutomations ?? true,
      isCustom: true,
      canDelegate: input.canDelegate ?? false,
      contextPaths: input.contextPaths ?? [],
      memoryEnabled: input.memoryEnabled ?? true,
      aiConnectionId: input.aiConnectionId,
      model: input.model,
      thinkingEffort: input.thinkingEffort ?? 'medium',
      standingInstructions: input.standingInstructions,
      toolGrants: input.toolGrants ?? {},
      params: input.params ?? {},
    };
    this.agents.set(id, bot);
    this.saveAgents();
    return bot;
  }

  /**
   * Deletes a custom Bot profile.
   */
  deleteCustomBot(id: string): boolean {
    const bot = this.agents.get(id);
    if (!bot || !bot.isCustom) return false;
    this.stopAgent(id);
    this.agents.delete(id);
    this.agentStates.delete(id);
    this.saveAgents();
    return true;
  }

  /**
   * Updates a single tool grant for a Bot (e.g., from "Always allow for this Bot").
   */
  updateBotGrant(id: string, toolName: string, decision: ToolGrantDecision) {
    const bot = this.agents.get(id);
    if (!bot) return;
    this.agents.set(id, {
      ...bot,
      toolGrants: {
        ...(bot.toolGrants ?? {}),
        [toolName]: decision,
      },
    });
    this.saveAgents();
  }

  /**
   * Runs a Bot with full access to tools & automations via its configured BYOAI connection.
   */
  async runBotPrompt(
    id: string,
    prompt: string,
    currentDirectory: string,
    onApprovalNeeded?: (request: BotApprovalRequest) => Promise<ApprovalDecision>,
  ): Promise<BotRunResult> {
    const bot = this.agents.get(id);
    if (!bot) {
      throw new Error(`Bot "${id}" not found.`);
    }
    return runBotWithTools({
      bot,
      prompt,
      currentDirectory,
      availableBots: this.getAgents(),
      onApprovalNeeded,
      onGrantUpdated: (toolName, decision) => this.updateBotGrant(id, toolName, decision),
    });
  }
}

/**
 * Singleton instance of the agent service.
 */
export const agentService = new AgentService();

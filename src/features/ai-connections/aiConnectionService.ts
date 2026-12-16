/**
 * Frontend IPC service for managing BYOAI connections in the Rust vault
 * and executing normalized model completions through `ai_proxy.rs`.
 */

import { invoke } from '@tauri-apps/api/core';
import type {
  AiCompleteRequest,
  AiCompleteResponse,
  AiConnectionProvider,
  AiConnectionSummary,
  BeginSignInResponse,
  SaveAiConnectionInput,
  ThinkingEffort,
} from './types';

const ACTIVE_CONNECTION_KEY = 'pfile-active-ai-connection-id';
const THINKING_EFFORT_KEY = 'pfile-ai-thinking-effort';

type ConnectionListener = (connections: AiConnectionSummary[]) => void;

class AiConnectionService {
  private connections: AiConnectionSummary[] = [];
  private listeners = new Set<ConnectionListener>();
  private initialized = false;

  subscribe(listener: ConnectionListener): () => void {
    this.listeners.add(listener);
    listener(this.connections);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const l of this.listeners) {
      l(this.connections);
    }
  }

  getCachedConnections(): AiConnectionSummary[] {
    return this.connections;
  }

  getActiveConnectionId(): string | null {
    return localStorage.getItem(ACTIVE_CONNECTION_KEY);
  }

  setActiveConnectionId(id: string | null) {
    if (id) {
      localStorage.setItem(ACTIVE_CONNECTION_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_CONNECTION_KEY);
    }
    this.notify();
  }

  getThinkingEffort(): ThinkingEffort {
    const val = localStorage.getItem(THINKING_EFFORT_KEY);
    if (val === 'low' || val === 'medium' || val === 'high') return val;
    return 'medium';
  }

  setThinkingEffort(effort: ThinkingEffort) {
    localStorage.setItem(THINKING_EFFORT_KEY, effort);
    this.notify();
  }

  getActiveConnection(): AiConnectionSummary | null {
    const id = this.getActiveConnectionId();
    if (!id) return this.connections[0] ?? null;
    return this.connections.find((c) => c.id === id) ?? this.connections[0] ?? null;
  }

  async initialize(legacySettings?: {
    provider?: string;
    apiKey?: string;
    model?: string;
    ollamaBaseUrl?: string;
    ollamaModel?: string;
    openRouter?: { apiKey?: string; model?: string };
  }): Promise<AiConnectionSummary[]> {
    if (!this.initialized && legacySettings) {
      try {
        await invoke<AiConnectionSummary[]>('migrate_legacy_ai_settings', {
          legacy: {
            provider: legacySettings.provider || 'anthropic',
            apiKey: legacySettings.apiKey || null,
            model: legacySettings.model || null,
            ollamaBaseUrl: legacySettings.ollamaBaseUrl || null,
            ollamaModel: legacySettings.ollamaModel || null,
            openRouterApiKey: legacySettings.openRouter?.apiKey || null,
            openRouterModel: legacySettings.openRouter?.model || null,
          },
        });
      } catch (e) {
        console.warn('[AiConnectionService] Legacy migration skipped:', e);
      }
    }
    this.initialized = true;
    return this.refresh();
  }

  async refresh(): Promise<AiConnectionSummary[]> {
    try {
      this.connections = await invoke<AiConnectionSummary[]>('list_ai_connections');
      if (this.connections.length > 0 && !this.getActiveConnectionId()) {
        this.setActiveConnectionId(this.connections[0].id);
      }
      this.notify();
      return this.connections;
    } catch (e) {
      console.warn('[AiConnectionService] Failed to list connections:', e);
      return this.connections;
    }
  }

  async saveConnection(input: SaveAiConnectionInput): Promise<AiConnectionSummary> {
    const saved = await invoke<AiConnectionSummary>('save_ai_connection', { input });
    await this.refresh();
    this.setActiveConnectionId(saved.id);
    return saved;
  }

  async deleteConnection(id: string): Promise<boolean> {
    const removed = await invoke<boolean>('delete_ai_connection', { id });
    if (this.getActiveConnectionId() === id) {
      this.setActiveConnectionId(null);
    }
    await this.refresh();
    return removed;
  }

  async testConnection(connectionId: string): Promise<string> {
    return invoke<string>('test_ai_connection', { connectionId });
  }

  async listModels(connectionId: string): Promise<string[]> {
    return invoke<string[]>('list_connection_models', { connectionId });
  }

  async beginSignIn(provider: AiConnectionProvider): Promise<BeginSignInResponse> {
    return invoke<BeginSignInResponse>('begin_provider_sign_in', { provider });
  }

  async finishSignIn(sessionId: string): Promise<AiConnectionSummary> {
    const conn = await invoke<AiConnectionSummary>('finish_provider_sign_in', { sessionId });
    await this.refresh();
    this.setActiveConnectionId(conn.id);
    return conn;
  }

  async completeManualSignIn(
    sessionId: string,
    pastedCode: string,
  ): Promise<AiConnectionSummary> {
    const conn = await invoke<AiConnectionSummary>('complete_manual_sign_in', {
      sessionId,
      pastedCode,
    });
    await this.refresh();
    this.setActiveConnectionId(conn.id);
    return conn;
  }

  async cancelSignIn(sessionId: string): Promise<boolean> {
    return invoke<boolean>('cancel_provider_sign_in', { sessionId });
  }

  async complete(req: AiCompleteRequest): Promise<AiCompleteResponse> {
    return invoke<AiCompleteResponse>('ai_complete', { req });
  }
}

export const aiConnectionService = new AiConnectionService();

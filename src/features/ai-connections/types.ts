/**
 * Types for OpenBot-style BYOAI connections, consumer subscription OAuth,
 * and normalized model proxy calls.
 */

export type AiConnectionProvider =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'xai'
  | 'cloudflare'
  | 'trustedrouter'
  | 'privatemode'
  | 'openrouter'
  | 'ollama'
  | 'openai-compatible';

export type AiConnectionLogin = 'plan' | 'api-key' | 'endpoint' | 'oauth';

export type ConnectionStatus = 'ready' | 'needs-reauth' | 'error';

export type ThinkingEffort = 'low' | 'medium' | 'high';

/** Sanitized connection metadata returned by the Rust vault (never contains secrets). */
export interface AiConnectionSummary {
  id: string;
  name: string;
  provider: AiConnectionProvider;
  loginKind: AiConnectionLogin;
  baseUrl?: string | null;
  defaultModel: string;
  accountLabel?: string | null;
  status: ConnectionStatus;
  lastError?: string | null;
  hasSecret: boolean;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface SaveAiConnectionInput {
  id?: string;
  name: string;
  provider: AiConnectionProvider;
  loginKind: AiConnectionLogin;
  baseUrl?: string;
  defaultModel: string;
  apiKey?: string;
  accountLabel?: string;
}

export interface BeginSignInResponse {
  sessionId: string;
  provider: AiConnectionProvider;
  authorizeUrl: string;
  manualUrl?: string | null;
  userCode?: string | null;
  verificationUri?: string | null;
  supportsManualCode: boolean;
}

export interface ProxyMessage {
  role: 'user' | 'assistant' | 'tool';
  content: unknown;
  toolCallId?: string;
  toolCalls?: ProxyToolCall[];
}

export interface ProxyToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ProxyToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface AiCompleteRequest {
  connectionId: string;
  model?: string;
  thinkingEffort?: ThinkingEffort;
  systemPrompt?: string;
  messages: ProxyMessage[];
  tools?: ProxyToolDef[];
  temperature?: number;
  maxTokens?: number;
}

export interface AiCompleteResponse {
  content: string;
  thinking?: string | null;
  toolCalls: ProxyToolCall[];
  stopReason: string;
  model: string;
  usage?: {
    inputTokens: number;
    outputTokens: number;
  } | null;
}

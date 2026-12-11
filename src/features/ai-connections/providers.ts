/**
 * Provider catalogue and endpoint presets modeled on CopilotKit/OpenBot.
 */

import type { AiConnectionLogin, AiConnectionProvider } from './types';

export interface AiProviderInfo {
  id: AiConnectionProvider;
  name: string;
  summary: string;
  logins: AiConnectionLogin[];
  defaultModel: string;
  caution?: {
    text: string;
    learnMoreUrl: string;
  };
}

export const AI_PROVIDERS: AiProviderInfo[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    summary: 'Sign in with ChatGPT Plus, Pro, Team or Enterprise, or use an API key.',
    logins: ['plan', 'api-key'],
    defaultModel: 'gpt-4.1',
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    summary: 'Sign in with a Claude Pro, Max, Team or Enterprise plan, or use an API key.',
    logins: ['plan', 'api-key'],
    defaultModel: 'claude-sonnet-4-20250514',
    caution: {
      text: 'A Claude plan carries a separate monthly pool of Agent SDK credits. When that pool is empty, Bots stop until it renews or you add API credits.',
      learnMoreUrl:
        'https://support.anthropic.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan',
    },
  },
  {
    id: 'google',
    name: 'Google Gemini',
    summary: 'Use a Google AI Studio key for the Gemini API.',
    logins: ['endpoint'],
    defaultModel: 'gemini-2.5-flash',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    summary: 'Sign in to your xAI account or use an xAI API key.',
    logins: ['oauth', 'endpoint'],
    defaultModel: 'grok-3',
  },
  {
    id: 'cloudflare',
    name: 'Cloudflare AI Gateway',
    summary: 'Sign in with Cloudflare to use AI Gateway models on your credits.',
    logins: ['oauth'],
    defaultModel: 'openai/gpt-4.1',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    summary: 'Access 100+ models from one OpenRouter API key.',
    logins: ['endpoint'],
    defaultModel: 'anthropic/claude-sonnet-4',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    summary: 'Run open models locally on your computer with zero API cost.',
    logins: ['endpoint'],
    defaultModel: 'llama3.2:3b',
  },
  {
    id: 'trustedrouter',
    name: 'TrustedRouter',
    summary: 'Use a TrustedRouter API key for models from many providers.',
    logins: ['endpoint'],
    defaultModel: 'anthropic/claude-sonnet-4',
  },
  {
    id: 'privatemode',
    name: 'Privatemode AI',
    summary: 'Use a Privatemode AI API key for confidential computing inference.',
    logins: ['endpoint'],
    defaultModel: 'glm-latest',
  },
  {
    id: 'openai-compatible',
    name: 'Any OpenAI-compatible endpoint',
    summary: 'Azure, Bedrock, Mistral, DeepSeek, vLLM, or your own server.',
    logins: ['endpoint'],
    defaultModel: 'gpt-4o',
  },
];

export const ENDPOINT_PRESETS: Partial<
  Record<
    AiConnectionProvider,
    { baseUrl: string; model: string; keyUrl?: string; keyLink?: string; requiresKey?: boolean }
  >
> = {
  google: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    model: 'gemini-2.5-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLink: 'Get a Google Gemini API key',
    requiresKey: true,
  },
  xai: {
    baseUrl: 'https://api.x.ai/v1',
    model: 'grok-3',
    keyUrl: 'https://console.x.ai/',
    keyLink: 'Get an xAI API key',
    requiresKey: true,
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-sonnet-4',
    keyUrl: 'https://openrouter.ai/keys',
    keyLink: 'Get an OpenRouter API key',
    requiresKey: true,
  },
  ollama: {
    baseUrl: 'http://localhost:11434',
    model: 'llama3.2:3b',
    requiresKey: false,
  },
  trustedrouter: {
    baseUrl: 'https://api.trustedrouter.com/v1',
    model: 'anthropic/claude-sonnet-4',
    keyUrl: 'https://trustedrouter.com/console/api-keys',
    keyLink: 'Get a TrustedRouter API key',
    requiresKey: true,
  },
  privatemode: {
    baseUrl: 'https://proxyless-api.privatemode.ai/v1',
    model: 'glm-latest',
    keyUrl: 'https://portal.privatemode.ai',
    keyLink: 'Get a Privatemode AI API key',
    requiresKey: true,
  },
};

export const PROVIDER_MODELS: Partial<Record<AiConnectionProvider, string[]>> = {
  openai: ['gpt-4.1', 'gpt-4.1-mini', 'o4-mini', 'gpt-4o'],
  anthropic: [
    'claude-sonnet-4-20250514',
    'claude-opus-4-20250514',
    'claude-3-5-haiku-20241022',
  ],
  google: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
  xai: ['grok-3', 'grok-3-mini'],
  cloudflare: ['openai/gpt-4.1', 'anthropic/claude-sonnet-4-5'],
  openrouter: [
    'anthropic/claude-sonnet-4',
    'openai/gpt-4.1',
    'google/gemini-2.5-pro',
    'deepseek/deepseek-r1',
  ],
};

export function providerById(id: string | null | undefined): AiProviderInfo | undefined {
  return AI_PROVIDERS.find((p) => p.id === id);
}

export function isEndpointAddress(address: string): boolean {
  try {
    const url = new URL(address.trim());
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.host.length > 0 &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

export function signInLabel(provider: AiConnectionProvider, login: AiConnectionLogin): string {
  if (login === 'plan') {
    return provider === 'anthropic' ? 'Claude plan' : 'ChatGPT plan';
  }
  if (login === 'api-key') return 'API key';
  if (login === 'oauth') return `${providerById(provider)?.name ?? provider} sign-in`;
  return 'Endpoint';
}

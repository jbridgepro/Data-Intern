/**
 * OpenBot-style "Connect your AI" chooser & connection manager.
 * Supports consumer subscription OAuth (ChatGPT Plan, Claude Plan, xAI, Cloudflare),
 * named endpoint presets (Gemini, OpenRouter, Ollama, etc.), and custom OpenAI-compatible endpoints.
 */

import { confirmDelete } from '@/components/ui/confirm';
import { useEffect, useState } from 'react';
import { openUrl } from '@tauri-apps/plugin-opener';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Key,
  Loader2,
  Plus,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { aiConnectionService } from '../aiConnectionService';
import {
  AI_PROVIDERS,
  ENDPOINT_PRESETS,
  isEndpointAddress,
  providerById,
  signInLabel,
} from '../providers';
import type {
  AiConnectionLogin,
  AiConnectionProvider,
  AiConnectionSummary,
  BeginSignInResponse,
} from '../types';

export function ConnectYourAIChooser() {
  const [connections, setConnections] = useState<AiConnectionSummary[]>([]);
  const [activeId, setActiveId] = useState<string | null>(() =>
    aiConnectionService.getActiveConnectionId(),
  );
  const [selectedProvider, setSelectedProvider] = useState<AiConnectionProvider | null>(null);
  const [loginMode, setLoginMode] = useState<AiConnectionLogin>('plan');
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [customName, setCustomName] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [pendingOAuth, setPendingOAuth] = useState<BeginSignInResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void aiConnectionService.initialize();
    return aiConnectionService.subscribe((list) => {
      setConnections(list);
      setActiveId(aiConnectionService.getActiveConnectionId());
    });
  }, []);

  const chooseProvider = (id: AiConnectionProvider) => {
    const info = providerById(id);
    const preset = ENDPOINT_PRESETS[id];
    setSelectedProvider(id);
    setLoginMode(info?.logins[0] ?? 'endpoint');
    setApiKey('');
    setBaseUrl(preset?.baseUrl ?? '');
    setModel(preset?.model ?? info?.defaultModel ?? '');
    setCustomName(info?.name ?? id);
    setManualCode('');
    setPendingOAuth(null);
    setError(null);
    setStatusMessage(null);
  };

  const handleStartOAuth = async () => {
    if (!selectedProvider) return;
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    try {
      const started = await aiConnectionService.beginSignIn(selectedProvider);
      setPendingOAuth(started);
      await openUrl(started.authorizeUrl);
      const connected = await aiConnectionService.finishSignIn(started.sessionId);
      setPendingOAuth(null);
      setSelectedProvider(null);
      setActiveId(connected.id);
      setStatusMessage(`Connected ${connected.name}.`);
    } catch (e: any) {
      setError(typeof e === 'string' ? e : e?.message || 'Sign-in failed.');
      setPendingOAuth(null);
    } finally {
      setBusy(false);
    }
  };

  const handleManualCodeSubmit = async () => {
    if (!pendingOAuth || !manualCode.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const connected = await aiConnectionService.completeManualSignIn(
        pendingOAuth.sessionId,
        manualCode,
      );
      setPendingOAuth(null);
      setSelectedProvider(null);
      setActiveId(connected.id);
      setStatusMessage(`Connected ${connected.name}.`);
    } catch (e: any) {
      setError(typeof e === 'string' ? e : e?.message || 'Could not verify code.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOAuth = async () => {
    if (!pendingOAuth) return;
    await aiConnectionService.cancelSignIn(pendingOAuth.sessionId);
    setPendingOAuth(null);
    setBusy(false);
  };

  const handleSaveKeyOrEndpoint = async () => {
    if (!selectedProvider) return;
    const preset = ENDPOINT_PRESETS[selectedProvider];
    const effectiveUrl = baseUrl.trim() || preset?.baseUrl || '';
    if (loginMode === 'endpoint' && effectiveUrl && !isEndpointAddress(effectiveUrl)) {
      setError('Enter a valid http:// or https:// endpoint URL.');
      return;
    }
    if ((loginMode === 'api-key' || preset?.requiresKey) && !apiKey.trim()) {
      setError('Enter an API key to continue.');
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const saved = await aiConnectionService.saveConnection({
        name: customName.trim() || providerById(selectedProvider)?.name || selectedProvider,
        provider: selectedProvider,
        loginKind: loginMode,
        baseUrl: effectiveUrl || undefined,
        defaultModel: model.trim() || providerById(selectedProvider)?.defaultModel || 'gpt-4.1',
        apiKey: apiKey.trim() || undefined,
      });
      setSelectedProvider(null);
      setActiveId(saved.id);
      setStatusMessage(`Saved ${saved.name}.`);
    } catch (e: any) {
      setError(typeof e === 'string' ? e : e?.message || 'Failed to save connection.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    setError(null);
    setStatusMessage(null);
    try {
      const msg = await aiConnectionService.testConnection(id);
      setStatusMessage(msg);
    } catch (e: any) {
      setError(typeof e === 'string' ? e : e?.message || 'Connection test failed.');
    } finally {
      setTestingId(null);
    }
  };

  const activeProviderInfo = selectedProvider ? providerById(selectedProvider) : undefined;
  const activePreset = selectedProvider ? ENDPOINT_PRESETS[selectedProvider] : undefined;

  return (
    <div className="space-y-6">
      {/* Connected AI Accounts */}
      <Card className="border-border bg-card text-card-foreground">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Your AI Connections
              </CardTitle>
              <CardDescription>
                Credentials are stored locally in an owner-only Rust vault, never in browser storage.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => chooseProvider('openai')}
              className="gap-1.5"
            >
              <Plus className="h-3.5 w-3.5" />
              Connect AI
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {connections.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
              No AI connections yet. Choose a subscription plan, API key, or local Ollama endpoint below.
            </div>
          ) : (
            connections.map((conn) => {
              const isActive = conn.id === activeId;
              return (
                <div
                  key={conn.id}
                  className={cn(
                    'flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 transition-colors',
                    isActive
                      ? 'border-primary/60 bg-primary/5'
                      : 'border-border bg-background hover:bg-muted/40',
                  )}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-sm text-foreground truncate">
                        {conn.name}
                      </span>
                      <Badge variant={conn.status === 'ready' ? 'default' : 'destructive'}>
                        {conn.status === 'ready' ? 'Ready' : conn.status}
                      </Badge>
                      {isActive && <Badge variant="secondary">Active</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {conn.defaultModel}
                      {conn.accountLabel ? ` · ${conn.accountLabel}` : ''}
                      {conn.loginKind === 'plan' ? ' · Subscription Plan' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {!isActive && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          aiConnectionService.setActiveConnectionId(conn.id);
                          setActiveId(conn.id);
                        }}
                      >
                        Set Active
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={testingId === conn.id}
                      onClick={() => handleTest(conn.id)}
                    >
                      {testingId === conn.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        'Test'
                      )}
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${conn.name}`}
                      onClick={async () => {
                        const confirmed = await confirmDelete({
                          title: `Remove ${conn.name}?`,
                          description: 'You will need to sign in or enter its key again to use it.',
                          confirmLabel: 'Remove',
                        });
                        if (confirmed) void aiConnectionService.deleteConnection(conn.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}

          {statusMessage && (
            <div className="flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}
          {error && (
            <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Provider Chooser */}
      <Card className="border-border bg-card text-card-foreground">
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            Add a Provider or Subscription
          </CardTitle>
          <CardDescription>
            Sign in with your existing ChatGPT or Claude plan, or connect an API key / local model.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {AI_PROVIDERS.map((p) => {
              const selected = selectedProvider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => chooseProvider(p.id)}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors',
                    selected
                      ? 'border-primary bg-primary/5'
                      : 'border-border bg-background hover:bg-muted/50',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="font-medium text-sm text-foreground">{p.name}</span>
                    {p.logins.includes('plan') && (
                      <Badge variant="secondary" className="text-[10px]">
                        Plan Sign-In
                      </Badge>
                    )}
                  </div>
                  <span className="text-xs text-muted-foreground line-clamp-2">{p.summary}</span>
                </button>
              );
            })}
          </div>

          {activeProviderInfo && (
            <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="font-semibold text-sm text-foreground">
                  Connect {activeProviderInfo.name}
                </h4>
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setSelectedProvider(null);
                    setPendingOAuth(null);
                  }}
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {activeProviderInfo.logins.length > 1 && (
                <div className="flex gap-2">
                  {activeProviderInfo.logins.map((mode) => (
                    <Button
                      key={mode}
                      type="button"
                      size="sm"
                      variant={loginMode === mode ? 'default' : 'outline'}
                      onClick={() => {
                        setLoginMode(mode);
                        setError(null);
                      }}
                    >
                      {signInLabel(activeProviderInfo.id, mode)}
                    </Button>
                  ))}
                </div>
              )}

              {activeProviderInfo.caution && loginMode === 'plan' && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                  <p>{activeProviderInfo.caution.text}</p>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 underline font-medium"
                    onClick={() => void openUrl(activeProviderInfo.caution!.learnMoreUrl)}
                  >
                    Learn more <ExternalLink className="h-3 w-3" />
                  </button>
                </div>
              )}

              {loginMode === 'plan' || loginMode === 'oauth' ? (
                <div className="space-y-3">
                  {!pendingOAuth ? (
                    <Button onClick={() => void handleStartOAuth()} disabled={busy} className="gap-2">
                      {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                      Sign in with {activeProviderInfo.name}
                    </Button>
                  ) : (
                    <div className="space-y-3 rounded-md border border-border bg-background p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm text-foreground flex items-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin text-primary" />
                          Waiting for browser sign-in…
                        </span>
                        <Button size="sm" variant="ghost" onClick={() => void handleCancelOAuth()}>
                          Cancel
                        </Button>
                      </div>
                      {pendingOAuth.userCode && (
                        <div className="text-xs text-muted-foreground">
                          Enter code <code className="font-mono font-bold text-foreground">{pendingOAuth.userCode}</code> in your browser.
                        </div>
                      )}
                      {pendingOAuth.supportsManualCode && pendingOAuth.manualUrl && (
                        <div className="space-y-2 border-t border-border pt-2">
                          <p className="text-xs text-muted-foreground">
                            Or open the{' '}
                            <button
                              type="button"
                              className="underline text-primary"
                              onClick={() => void openUrl(pendingOAuth.manualUrl!)}
                            >
                              manual code page
                            </button>{' '}
                            and paste <code className="font-mono">code#state</code> below:
                          </p>
                          <div className="flex gap-2">
                            <Input
                              value={manualCode}
                              onChange={(e) => setManualCode(e.target.value)}
                              placeholder="Paste code#state"
                            />
                            <Button
                              size="sm"
                              onClick={() => void handleManualCodeSubmit()}
                              disabled={!manualCode.trim()}
                            >
                              Verify
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="conn-name">Display Name</Label>
                      <Input
                        id="conn-name"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        placeholder={activeProviderInfo.name}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="conn-model">Default Model</Label>
                      <Input
                        id="conn-model"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        placeholder={activeProviderInfo.defaultModel}
                      />
                    </div>
                  </div>

                  {loginMode === 'endpoint' && (
                    <div className="space-y-1.5">
                      <Label htmlFor="conn-url" className="flex items-center gap-1.5">
                        <Server className="h-3.5 w-3.5" />
                        Base URL
                      </Label>
                      <Input
                        id="conn-url"
                        value={baseUrl}
                        onChange={(e) => setBaseUrl(e.target.value)}
                        placeholder="https://api.openai.com/v1"
                      />
                    </div>
                  )}

                  {(loginMode === 'api-key' || activePreset?.requiresKey !== false) && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Label htmlFor="conn-key" className="flex items-center gap-1.5">
                          <Key className="h-3.5 w-3.5" />
                          API Key
                        </Label>
                        {activePreset?.keyUrl && (
                          <button
                            type="button"
                            className="text-xs text-primary underline inline-flex items-center gap-1"
                            onClick={() => void openUrl(activePreset.keyUrl!)}
                          >
                            {activePreset.keyLink || 'Get API Key'}
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <Input
                        id="conn-key"
                        type="password"
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        placeholder="sk-..."
                      />
                    </div>
                  )}

                  <Button onClick={() => void handleSaveKeyOrEndpoint()} disabled={busy}>
                    {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                    Save Connection
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

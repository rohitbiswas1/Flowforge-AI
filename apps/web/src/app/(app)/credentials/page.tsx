'use client';

import * as React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link2Off,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { INTEGRATION_DEFINITIONS, getIntegrationDefinition } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { Input } from '@/components/ui/input';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

const PROVIDER_TOKEN_HELP: Record<
  string,
  { where: string; scopes: string; linkUrl?: string; linkLabel?: string }
> = {
  google_sheets: {
    where: 'Use "Connect Google Account (OAuth 2.0)" above for instant one-click sign-in.',
    scopes: 'Requests Google Sheets access (spreadsheets) so workflows can read, append, and format sheets.',
  },
  gmail: {
    where: 'Use "Connect Google Account (OAuth 2.0)" above for instant one-click sign-in.',
    scopes: 'Requests Gmail access (gmail.compose, gmail.readonly, gmail.modify) for drafts, emails, and inbox triggers.',
  },
  github: {
    where: 'Generate a Fine-Grained or Classic Personal Access Token in GitHub Developer Settings.',
    scopes: 'Required permissions: Issues (Read & Write), Contents (Read), Pull Requests (Read) — or classic "repo" scope.',
    linkUrl: 'https://github.com/settings/tokens?type=beta',
    linkLabel: 'Open GitHub Token Settings',
  },
  gemini: {
    where: 'Create a free API key in Google AI Studio.',
    scopes: 'Standard Gemini API key (starts with AIza...) with Generative Language API enabled.',
    linkUrl: 'https://aistudio.google.com/apikey',
    linkLabel: 'Get Gemini API Key at Google AI Studio',
  },
  telegram: {
    where: 'Open @BotFather in Telegram, send /newbot, and copy the HTTP API bot token.',
    scopes: 'Bot token only (format 123456:ABC-DEF...). Make sure you also send /start to your bot.',
    linkUrl: 'https://t.me/BotFather',
    linkLabel: 'Open @BotFather in Telegram',
  },
  http_api: {
    where: 'Copy the Bearer token, API key, or username/password from your target service dashboard.',
    scopes: 'Grant only the minimum read/write scopes needed for your HTTP Request nodes.',
  },
};

interface CredentialItem {
  id: string;
  name: string;
  provider: string;
  authType: string;
  maskedPreview: string;
  healthStatus: 'HEALTHY' | 'EXPIRED' | 'REVOKED' | 'INVALID' | 'INSUFFICIENT_SCOPES' | 'UNKNOWN';
  lastError: string | null;
  scopes: string[];
  accountEmail: string | null;
  accountName: string | null;
  lastVerifiedAt: string | null;
  workflowsUsingCount: number;
  createdAt: string;
}

const HEALTH_BADGE: Record<
  CredentialItem['healthStatus'],
  { label: string; tone: 'emerald' | 'amber' | 'rose' | 'neutral' }
> = {
  HEALTHY: { label: 'Healthy', tone: 'emerald' },
  UNKNOWN: { label: 'Unverified', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'amber' },
  INSUFFICIENT_SCOPES: { label: 'Missing Scopes', tone: 'amber' },
  REVOKED: { label: 'Disconnected', tone: 'rose' },
  INVALID: { label: 'Invalid', tone: 'rose' },
};

export default function CredentialsPage() {
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    toast,
  } = useApp();
  const [credentials, setCredentials] = React.useState<CredentialItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [verifyingId, setVerifyingId] = React.useState<string | null>(null);

  const [addOpen, setAddOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [provider, setProvider] = React.useState('http_api');
  const [httpAuthType, setHttpAuthType] = React.useState('bearer_token');
  const [httpHeaderName, setHttpHeaderName] = React.useState('X-API-Key');
  const [httpUsername, setHttpUsername] = React.useState('');
  const [httpPassword, setHttpPassword] = React.useState('');
  const [secret, setSecret] = React.useState('');
  const [showSecret, setShowSecret] = React.useState(false);

  const [editTarget, setEditTarget] = React.useState<CredentialItem | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editSecret, setEditSecret] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<CredentialItem | null>(null);

  const activeProviders = React.useMemo(
    () => INTEGRATION_DEFINITIONS.filter((d) => !d.comingSoon),
    [],
  );

  const selectedDef = React.useMemo(() => getIntegrationDefinition(provider), [provider]);

  React.useEffect(() => {
    document.title = 'Credentials — FlowForge AI';
  }, []);

  const loadCredentials = React.useCallback(async () => {
    if (!activeWorkspace) {
      if (workspacesInitialized && !loadingWorkspaces) {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWithTimeout(
        `/api/backend/workspaces/${activeWorkspace.id}/credentials`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load credentials.'));
        return;
      }
      const body = (await res.json()) as { credentials: CredentialItem[] };
      setCredentials(body.credentials);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load credentials.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized]);

  React.useEffect(() => {
    void loadCredentials();
  }, [loadCredentials]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const oauthError = params.get('oauth_error');
    const preselect = params.get('provider');
    if (preselect && activeProviders.some((p) => p.provider === preselect)) {
      setProvider(preselect);
      setAddOpen(true);
    }
    if (connected) {
      toast(`Connected ${connected} account successfully`, 'success');
    } else if (oauthError) {
      toast(`OAuth connection failed: ${oauthError}`, 'error');
    }
  }, [activeProviders, toast]);

  async function handleStartOAuth(targetProvider: string) {
    if (!activeWorkspace) return;
    const originParam = encodeURIComponent(window.location.origin);
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/oauth/${targetProvider}/start?redirectOrigin=${originParam}`,
      { cache: 'no-store' },
    );
    const body = (await res.json()) as { authorizeUrl?: string; error?: { message?: string } };
    if (!res.ok || !body.authorizeUrl) {
      toast(body.error?.message ?? 'OAuth is not configured on this server.', 'error');
      return;
    }
    window.location.href = body.authorizeUrl;
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace) return;

    let finalSecret = secret.trim();
    let authType = selectedDef?.defaultAuthType ?? 'api_key';

    if (provider === 'http_api') {
      authType = httpAuthType as typeof authType;
      finalSecret = JSON.stringify({
        authType: httpAuthType,
        token: secret.trim(),
        headerName: httpHeaderName.trim() || 'X-API-Key',
        username: httpUsername.trim(),
        password: httpPassword,
      });
    }

    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim(),
        provider,
        authType,
        secret: finalSecret,
      }),
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to store credential', 'error');
      return;
    }
    setAddOpen(false);
    setName('');
    setSecret('');
    setHttpUsername('');
    setHttpPassword('');
    toast('Credential encrypted and stored', 'success');
    await loadCredentials();
  }

  async function handleVerify(id: string) {
    if (!activeWorkspace) return;
    setVerifyingId(id);
    try {
      const res = await fetch(
        `/api/backend/workspaces/${activeWorkspace.id}/credentials/${id}/verify`,
        { method: 'POST' },
      );
      const body = (await res.json()) as {
        verification?: { healthy: boolean; error?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        toast(body.error?.message ?? 'Verification failed', 'error');
      } else if (body.verification?.healthy) {
        toast('Credential verified successfully', 'success');
      } else {
        toast(body.verification?.error ?? 'Credential verification failed', 'error');
      }
      await loadCredentials();
    } finally {
      setVerifyingId(null);
    }
  }

  async function handleDisconnect(id: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/credentials/${id}/disconnect`,
      { method: 'POST' },
    );
    if (!res.ok) {
      toast('Failed to disconnect credential', 'error');
      return;
    }
    toast('Credential disconnected', 'default');
    await loadCredentials();
  }

  async function handleEditSave(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || !editTarget) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/credentials/${editTarget.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim() || undefined,
          ...(editSecret.trim() ? { secret: editSecret.trim() } : {}),
        }),
      },
    );
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to update credential', 'error');
      return;
    }
    setEditTarget(null);
    setEditSecret('');
    toast('Credential updated', 'success');
    await loadCredentials();
  }

  async function handleDelete() {
    if (!activeWorkspace || !deleteTarget) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/credentials/${deleteTarget.id}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      toast('Failed to delete credential', 'error');
      return;
    }
    setDeleteTarget(null);
    toast('Credential deleted', 'success');
    await loadCredentials();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Credentials</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Secrets are encrypted with AES-256-GCM on the server and never returned in plaintext.
          </p>
        </div>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Add credential
        </Button>
      </div>

      <div className="flex items-center gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-400">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        <span>
          {`Workspace-isolated vault: credentials stored here are accessible only to authorized members of ${activeWorkspace?.name ?? 'this workspace'}.`}
        </span>
      </div>

      <WakingServerNotice
        show={useSlowLoading(
          (loadingWorkspaces || loading) && !workspaceError && !error,
          3000,
        )}
      />

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : workspaceError || error ? (
        <ErrorRetryState
          title="Could not load credentials"
          message={workspaceError ?? error ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadCredentials();
            }
          }}
        />
      ) : credentials.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-4 w-4" />}
          title="No credentials stored"
          description="Connect GitHub, Google Sheets, Gmail, Telegram, or REST API keys for your workflows."
          action={
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add credential
            </Button>
          }
        />
      ) : (
        <div className="space-y-3">
          {credentials.map((cred) => {
            const badge = HEALTH_BADGE[cred.healthStatus] ?? HEALTH_BADGE.UNKNOWN;
            const isOAuth = cred.authType === 'oauth2';
            return (
              <Card key={cred.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{cred.name}</span>
                      <Badge tone="neutral">{cred.provider}</Badge>
                      <Badge tone={badge.tone}>
                        {cred.healthStatus === 'HEALTHY' && (
                          <CheckCircle2 className="mr-1 h-3 w-3" />
                        )}
                        {badge.label}
                      </Badge>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--text-muted)]">
                      {cred.maskedPreview} • {cred.authType} • Used in {cred.workflowsUsingCount}{' '}
                      workflow node(s)
                    </p>
                    {(cred.accountEmail || cred.accountName) && (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Account: {cred.accountName ?? ''}
                        {cred.accountEmail ? ` (${cred.accountEmail})` : ''}
                      </p>
                    )}
                    {cred.scopes.length > 0 && (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Scopes: {cred.scopes.join(', ')}
                      </p>
                    )}
                    {cred.lastVerifiedAt && (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Last verified: {new Date(cred.lastVerifiedAt).toLocaleString()}
                      </p>
                    )}
                    {cred.lastError && (
                      <p className="flex items-center gap-1 text-[11px] text-rose-400">
                        <AlertTriangle className="h-3 w-3 shrink-0" />
                        {cred.lastError}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={verifyingId === cred.id}
                      onClick={() => void handleVerify(cred.id)}
                    >
                      {verifyingId === cred.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Verify
                    </Button>
                    {isOAuth && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleStartOAuth(cred.provider)}
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Reconnect
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Edit credential"
                      onClick={() => {
                        setEditTarget(cred);
                        setEditName(cred.name);
                        setEditSecret('');
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Disconnect"
                      onClick={() => void handleDisconnect(cred.id)}
                    >
                      <Link2Off className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Delete"
                      onClick={() => setDeleteTarget(cred)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Add Credential Dialog */}
      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Integration Credential"
        description="Secrets are encrypted immediately with AES-256-GCM before storage."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="cred-provider" className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
              Provider
            </label>
            <select
              id="cred-provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
            >
              {activeProviders.map((item) => (
                <option key={item.provider} value={item.provider}>
                  {item.name} ({item.defaultAuthType})
                </option>
              ))}
            </select>
          </div>

          {(provider === 'google_sheets' || provider === 'gmail') ? (
            <div className="space-y-3">
              <div className="space-y-3 rounded-md border border-violet-500/30 bg-violet-500/5 p-3">
                <p className="text-xs text-[var(--text-muted)]">
                  Connect your Google account securely using OAuth 2.0 + PKCE. Manual secrets are not needed for Google integrations.
                </p>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleStartOAuth(provider)}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Connect Google Account (OAuth 2.0)
                </Button>
              </div>
              {PROVIDER_TOKEN_HELP[provider] && (
                <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs">
                  <p className="font-medium text-[var(--text)]">Requested Permissions</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {PROVIDER_TOKEN_HELP[provider].scopes}
                  </p>
                </div>
              )}
              <div className="flex justify-end">
                <Button type="button" variant="ghost" onClick={() => setAddOpen(false)}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <>
              {PROVIDER_TOKEN_HELP[provider] && (
                <div className="space-y-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs">
                  <p className="font-medium text-[var(--text)]">How to get your token &amp; scopes</p>
                  <p className="text-[11px] text-[var(--text-muted)]">{PROVIDER_TOKEN_HELP[provider].where}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    <strong>Required scopes:</strong> {PROVIDER_TOKEN_HELP[provider].scopes}
                  </p>
                  {PROVIDER_TOKEN_HELP[provider].linkUrl && (
                    <a
                      href={PROVIDER_TOKEN_HELP[provider].linkUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-400 hover:underline"
                    >
                      {PROVIDER_TOKEN_HELP[provider].linkLabel}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              )}

              <Input
                label="Credential Name"
                placeholder={`e.g. Production ${selectedDef?.name ?? provider}`}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />

              {provider === 'http_api' ? (
                <div className="space-y-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-[var(--text-muted)]">
                      Auth Method
                    </label>
                    <select
                      value={httpAuthType}
                      onChange={(e) => setHttpAuthType(e.target.value)}
                      className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
                    >
                      <option value="bearer_token">Bearer Token</option>
                      <option value="api_key">API Key Header</option>
                      <option value="basic_auth">Basic Auth</option>
                    </select>
                  </div>
                  {httpAuthType === 'basic_auth' ? (
                    <>
                      <Input
                        label="Username"
                        value={httpUsername}
                        onChange={(e) => setHttpUsername(e.target.value)}
                        required
                      />
                      <Input
                        label="Password"
                        type="password"
                        autoComplete="new-password"
                        value={httpPassword}
                        onChange={(e) => setHttpPassword(e.target.value)}
                        required
                      />
                    </>
                  ) : (
                    <>
                      {httpAuthType === 'api_key' && (
                        <Input
                          label="Header Name"
                          value={httpHeaderName}
                          onChange={(e) => setHttpHeaderName(e.target.value)}
                          placeholder="X-API-Key"
                        />
                      )}
                      <div className="space-y-1.5">
                        <label htmlFor="cred-http-secret" className="block text-xs font-medium text-[var(--text-muted)]">
                          {httpAuthType === 'api_key' ? 'API Key' : 'Bearer Token'}
                        </label>
                        <div className="relative">
                          <input
                            id="cred-http-secret"
                            type={showSecret ? 'text' : 'password'}
                            autoComplete="new-password"
                            placeholder="Paste token..."
                            value={secret}
                            onChange={(e) => setSecret(e.target.value)}
                            required
                            className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 pr-9 text-sm text-[var(--text)] focus:border-violet-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowSecret((p) => !p)}
                            aria-label={showSecret ? 'Hide token' : 'Show token'}
                            className="absolute right-2.5 top-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                          >
                            {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label htmlFor="cred-secret-input" className="block text-xs font-medium text-[var(--text-muted)]">
                    {provider === 'telegram'
                      ? 'Bot Token (from @BotFather)'
                      : provider === 'github'
                        ? 'Personal Access Token'
                        : provider === 'gemini'
                          ? 'Gemini API Key'
                          : 'Secret / Token'}
                  </label>
                  <div className="relative">
                    <input
                      id="cred-secret-input"
                      type={showSecret ? 'text' : 'password'}
                      autoComplete="new-password"
                      placeholder="Paste masked token or API key..."
                      value={secret}
                      onChange={(e) => setSecret(e.target.value)}
                      required
                      className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 pr-9 text-sm text-[var(--text)] focus:border-violet-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecret((p) => !p)}
                      aria-label={showSecret ? 'Hide token' : 'Show token'}
                      className="absolute right-2.5 top-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setAddOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Encrypt &amp; Save</Button>
              </div>
            </>
          )}
        </form>
      </Dialog>

      {/* Edit Credential Dialog */}
      <Dialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Edit Credential"
        description="Update the display name or rotate the encrypted secret."
      >
        <form onSubmit={handleEditSave} className="space-y-4">
          <Input
            label="Credential Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />
          <Input
            label="New Secret (leave blank to keep existing)"
            type="password"
            value={editSecret}
            onChange={(e) => setEditSecret(e.target.value)}
            placeholder="••••••••"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save Changes</Button>
          </div>
        </form>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Credential"
        description={`Are you sure you want to permanently delete "${deleteTarget?.name}"?`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            Delete credential
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

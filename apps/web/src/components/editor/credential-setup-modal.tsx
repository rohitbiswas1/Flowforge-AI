'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, ExternalLink, KeyRound, Loader2, RefreshCw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

export interface RequiredCredentialNeed {
  nodeId: string;
  nodeLabel: string;
  provider: string;
  reason: string;
  status: 'missing' | 'expired' | 'unhealthy';
  statusMessage: string;
  existingHealthyCredentialId?: string;
  existingHealthyCredentialName?: string;
}

export interface WorkflowSetupBlocker {
  nodeId?: string;
  nodeLabel: string;
  field?: string;
  fieldLabel?: string;
  placeholder?: string;
  code: string;
  message: string;
}

const PROVIDER_META: Record<
  string,
  {
    label: string;
    supportsOAuth: boolean;
    supportsApiKey: boolean;
    keyUrl?: string;
    keyLinkLabel?: string;
    keyPlaceholder?: string;
  }
> = {
  google_sheets: {
    label: 'Google Sheets',
    supportsOAuth: true,
    supportsApiKey: false,
  },
  gmail: {
    label: 'Gmail',
    supportsOAuth: true,
    supportsApiKey: false,
  },
  github: {
    label: 'GitHub',
    supportsOAuth: false,
    supportsApiKey: true,
    keyUrl: 'https://github.com/settings/tokens?type=beta',
    keyLinkLabel: 'Create GitHub Personal Access Token (Issues, Contents, PRs read)',
    keyPlaceholder: 'github_pat_...',
  },
  gemini: {
    label: 'Google Gemini',
    supportsOAuth: false,
    supportsApiKey: true,
    keyUrl: 'https://aistudio.google.com/apikey',
    keyLinkLabel: 'Get your Gemini API key from Google AI Studio',
    keyPlaceholder: 'AIza...',
  },
  telegram: {
    label: 'Telegram Bot',
    supportsOAuth: false,
    supportsApiKey: true,
    keyUrl: 'https://t.me/BotFather',
    keyLinkLabel: 'Create a bot token via @BotFather',
    keyPlaceholder: '123456:ABC-DEF...',
  },
  http_api: {
    label: 'HTTP API Key / Token',
    supportsOAuth: false,
    supportsApiKey: true,
    keyPlaceholder: 'Paste Bearer token or API key',
  },
};

export function CredentialSetupModal({
  open,
  onClose,
  workspaceId,
  mode = 'run',
  needs,
  blockers = [],
  onBeforeOAuthRedirect,
  onAttachCredential,
  onApplyBlockerConfig,
  onInspectNode,
  onAllResolved,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  mode?: 'run' | 'activate';
  needs: RequiredCredentialNeed[];
  blockers?: WorkflowSetupBlocker[];
  onBeforeOAuthRedirect: () => Promise<void>;
  onAttachCredential: (nodeId: string, credentialId: string) => void;
  onApplyBlockerConfig?: (nodeId: string, field: string, value: string) => void;
  onInspectNode?: (nodeId: string) => void;
  onAllResolved: () => void;
}) {
  const [secretsByNode, setSecretsByNode] = React.useState<Record<string, string>>({});
  const [blockerValues, setBlockerValues] = React.useState<Record<string, string>>({});
  const [savingNodeId, setSavingNodeId] = React.useState<string | null>(null);
  const [oauthLoadingProvider, setOauthLoadingProvider] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  async function handleStartOAuth(provider: string) {
    setError(null);
    setOauthLoadingProvider(provider);
    try {
      await onBeforeOAuthRedirect();
      const originParam = encodeURIComponent(window.location.origin);
      const returnTo = encodeURIComponent(window.location.pathname);
      const res = await fetch(
        `/api/backend/workspaces/${workspaceId}/oauth/${provider}/start?redirectOrigin=${originParam}&returnTo=${returnTo}`,
        { cache: 'no-store' },
      );
      const body = (await res.json()) as { authorizeUrl?: string; error?: { message?: string } };
      if (!res.ok || !body.authorizeUrl) {
        setError(body.error?.message ?? `OAuth is not configured for ${provider}.`);
        return;
      }
      window.location.href = body.authorizeUrl;
    } catch {
      setError('Failed to start OAuth connection. Please try again.');
    } finally {
      setOauthLoadingProvider(null);
    }
  }

  async function handleSaveApiKey(need: RequiredCredentialNeed) {
    const secret = (secretsByNode[need.nodeId] ?? '').trim();
    if (!secret) {
      setError(`Please paste your ${PROVIDER_META[need.provider]?.label ?? need.provider} key.`);
      return;
    }
    setError(null);
    setSavingNodeId(need.nodeId);
    try {
      const meta = PROVIDER_META[need.provider];
      const name = `${meta?.label ?? need.provider} (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`;
      const res = await fetch(`/api/backend/workspaces/${workspaceId}/credentials`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          provider: need.provider,
          authType: need.provider === 'telegram' ? 'bot_token' : 'api_key',
          secret,
        }),
      });
      const body = (await res.json()) as { credential?: { id: string }; error?: { message?: string } };
      if (!res.ok || !body.credential) {
        setError(body.error?.message ?? 'Could not save credential.');
        return;
      }
      onAttachCredential(need.nodeId, body.credential.id);
      if (needs.length <= 1 && blockers.length === 0) {
        onAllResolved();
      }
    } finally {
      setSavingNodeId(null);
    }
  }

  function handleSaveBlockerField(blocker: WorkflowSetupBlocker) {
    if (!blocker.nodeId || !blocker.field || !onApplyBlockerConfig) return;
    const key = `${blocker.nodeId}:${blocker.field}`;
    const value = (blockerValues[key] ?? '').trim();
    if (!value) {
      setError(`Please enter ${blocker.fieldLabel ?? blocker.field} for "${blocker.nodeLabel}".`);
      return;
    }
    setError(null);
    onApplyBlockerConfig(blocker.nodeId, blocker.field, value);
    if (needs.length === 0 && blockers.length <= 1) {
      onAllResolved();
    }
  }

  const actionVerb = mode === 'activate' ? 'Activating' : 'Running';
  const title =
    needs.length > 0 && blockers.length > 0
      ? `Complete Workflow Setup Before ${actionVerb}`
      : blockers.length > 0
        ? `Fix Missing Configuration Before ${actionVerb}`
        : 'Connect Required Accounts';

  const description =
    blockers.length > 0
      ? `Resolve every missing connection and required step parameter below before ${mode === 'activate' ? 'activating' : 'running'}.`
      : `Connect or reconnect your own workspace credentials below to ${mode === 'activate' ? 'activate' : 'run'} this workflow.`;

  return (
    <Dialog open={open} onClose={onClose} title={title} description={description}>
      <div className="max-h-[70vh] space-y-3 overflow-y-auto pr-1">
        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-400">
            {error}
          </div>
        )}

        {needs.map((need) => {
          const meta = PROVIDER_META[need.provider] ?? {
            label: need.provider,
            supportsOAuth: false,
            supportsApiKey: true,
          };
          const isExpired = need.status === 'expired' || need.status === 'unhealthy';
          return (
            <div
              key={need.nodeId}
              className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-3.5 w-3.5 text-violet-400" />
                  <span className="font-semibold">{meta.label}</span>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    for “{need.nodeLabel}”
                  </span>
                </div>
                <Badge tone={isExpired ? 'amber' : 'rose'}>
                  {isExpired ? 'Needs Reconnect' : 'Not Connected'}
                </Badge>
              </div>

              <p className="text-[11px] text-[var(--text-muted)]">{need.reason}</p>
              <p className="text-[11px] text-amber-300">{need.statusMessage}</p>

              {need.existingHealthyCredentialId && (
                <div className="flex items-center justify-between gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2.5 py-2">
                  <span className="text-[11px] text-emerald-300">
                    Found connected credential: <strong>{need.existingHealthyCredentialName}</strong>
                  </span>
                  <Button
                    size="sm"
                    onClick={() => {
                      onAttachCredential(need.nodeId, need.existingHealthyCredentialId!);
                      if (needs.length <= 1 && blockers.length === 0) onAllResolved();
                    }}
                  >
                    Use &amp; Continue
                  </Button>
                </div>
              )}

              {meta.supportsOAuth && (
                <Button
                  size="sm"
                  disabled={oauthLoadingProvider === need.provider}
                  onClick={() => void handleStartOAuth(need.provider)}
                >
                  {oauthLoadingProvider === need.provider ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isExpired ? (
                    <RefreshCw className="h-3.5 w-3.5" />
                  ) : (
                    <ExternalLink className="h-3.5 w-3.5" />
                  )}
                  {isExpired ? `Reconnect ${meta.label}` : `Connect ${meta.label}`}
                </Button>
              )}

              {meta.supportsApiKey && (
                <div className="space-y-2 pt-1">
                  {meta.keyUrl && (
                    <a
                      href={meta.keyUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-violet-400 hover:underline"
                    >
                      {meta.keyLinkLabel ?? 'Get API key'} <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <div className="flex gap-2">
                    <Input
                      type="password"
                      value={secretsByNode[need.nodeId] ?? ''}
                      onChange={(e) =>
                        setSecretsByNode((prev) => ({ ...prev, [need.nodeId]: e.target.value }))
                      }
                      placeholder={meta.keyPlaceholder ?? 'Paste API key'}
                      className="h-8 text-xs"
                    />
                    <Button
                      size="sm"
                      disabled={savingNodeId === need.nodeId}
                      onClick={() => void handleSaveApiKey(need)}
                    >
                      {savingNodeId === need.nodeId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        'Save & Continue'
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {blockers.map((b, idx) => {
          const valKey = b.nodeId && b.field ? `${b.nodeId}:${b.field}` : '';
          return (
            <div
              key={`${b.code}-${b.nodeId ?? idx}-${b.field ?? idx}`}
              className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  <span className="font-semibold text-[var(--text)]">{b.nodeLabel}</span>
                </div>
                <Badge tone="amber">Required Field</Badge>
              </div>
              <p className="text-[11px] text-amber-200">{b.message}</p>

              {b.nodeId && b.field && onApplyBlockerConfig ? (
                <div className="flex gap-2 pt-1">
                  <Input
                    value={blockerValues[valKey] ?? ''}
                    onChange={(e) =>
                      setBlockerValues((prev) => ({ ...prev, [valKey]: e.target.value }))
                    }
                    placeholder={b.placeholder ?? `Enter ${b.fieldLabel ?? b.field}...`}
                    className="h-8 text-xs"
                  />
                  <Button size="sm" onClick={() => handleSaveBlockerField(b)}>
                    Save
                  </Button>
                </div>
              ) : (
                b.nodeId &&
                onInspectNode && (
                  <Button size="sm" variant="outline" onClick={() => onInspectNode(b.nodeId!)}>
                    Edit in Node Inspector
                  </Button>
                )
              )}
            </div>
          );
        })}

        <div className="flex items-center justify-between pt-2 text-[11px] text-[var(--text-muted)]">
          <Link href="/guide#credentials" className="text-violet-400 hover:underline">
            Need help connecting credentials?
          </Link>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

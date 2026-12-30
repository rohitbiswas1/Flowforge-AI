'use client';

import * as React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ExternalLink,
  Github,
  Globe,
  Mail,
  Plug,
  RefreshCw,
  Search,
  Send,
  Sheet,
  Sparkles,
} from 'lucide-react';
import type { IntegrationDefinition } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface IntegrationCatalogView extends IntegrationDefinition {
  status: 'CONNECTED' | 'NOT_CONNECTED' | 'COMING_SOON' | 'CONFIGURATION_REQUIRED';
  oauthConfigured: boolean;
  credentialCount: number;
  lastCheckedAt: string | null;
}

const STATUS_BADGE: Record<
  IntegrationCatalogView['status'],
  { label: string; tone: 'emerald' | 'neutral' | 'amber' | 'violet' }
> = {
  CONNECTED: { label: 'Connected', tone: 'emerald' },
  NOT_CONNECTED: { label: 'Not connected', tone: 'neutral' },
  COMING_SOON: { label: 'Coming soon', tone: 'violet' },
  CONFIGURATION_REQUIRED: { label: 'Needs verification', tone: 'amber' },
};

function ProviderIcon({ icon }: { icon: string }) {
  const cls = 'h-4 w-4 text-violet-400';
  switch (icon) {
    case 'Globe':
      return <Globe className={cls} />;
    case 'Github':
      return <Github className={cls} />;
    case 'Sheet':
      return <Sheet className={cls} />;
    case 'Mail':
      return <Mail className={cls} />;
    case 'Send':
      return <Send className={cls} />;
    case 'Sparkles':
      return <Sparkles className={cls} />;
    default:
      return <Plug className={cls} />;
  }
}

export default function IntegrationsPage() {
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    toast,
  } = useApp();
  const [items, setItems] = React.useState<IntegrationCatalogView[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [category, setCategory] = React.useState('All');
  const [selected, setSelected] = React.useState<IntegrationCatalogView | null>(null);
  const [verifying, setVerifying] = React.useState<string | null>(null);

  React.useEffect(() => {
    document.title = 'Integrations — FlowForge AI';
  }, []);

  const loadIntegrations = React.useCallback(async () => {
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
        `/api/backend/workspaces/${activeWorkspace.id}/integrations`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load integrations.'));
        return;
      }
      const d = (await res.json()) as { integrations: IntegrationCatalogView[] };
      setItems(d.integrations);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load integrations.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized]);

  React.useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const categories = React.useMemo(
    () => ['All', ...Array.from(new Set(items.map((i) => i.category)))],
    [items],
  );

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== 'All' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.provider.toLowerCase().includes(q) ||
        item.operations.some((op) => op.name.toLowerCase().includes(q))
      );
    });
  }, [items, search, category]);

  async function handleVerify(provider: string) {
    if (!activeWorkspace) return;
    setVerifying(provider);
    try {
      const res = await fetch(
        `/api/backend/workspaces/${activeWorkspace.id}/integrations/${provider}/verify`,
        { method: 'POST' },
      );
      const body = (await res.json()) as {
        verification?: { healthy: boolean; error?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        toast(body.error?.message ?? 'Verification failed', 'error');
      } else if (body.verification?.healthy) {
        toast(`${provider} verified successfully`, 'success');
      } else {
        toast(body.verification?.error ?? 'Verification failed', 'error');
      }
      await loadIntegrations();
    } finally {
      setVerifying(null);
    }
  }

  async function handleStartOAuth(provider: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/oauth/${provider}/start`,
      { cache: 'no-store' },
    );
    const body = (await res.json()) as { authorizeUrl?: string; error?: { message?: string } };
    if (!res.ok || !body.authorizeUrl) {
      toast(body.error?.message ?? 'OAuth is not configured on this server.', 'error');
      return;
    }
    window.location.href = body.authorizeUrl;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Integrations Marketplace</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Connect REST APIs, GitHub, Google Sheets, Gmail, and Telegram bots with verified
            workspace credentials.
          </p>
        </div>
        <Link href="/credentials">
          <Button variant="outline" size="sm">
            Manage credentials
          </Button>
        </Link>
      </div>

      {/* Search & Category Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-xs">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            placeholder="Search integrations or operations..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-violet-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-md px-2.5 py-1 text-xs transition ${
                category === cat
                  ? 'bg-violet-600 text-white'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <WakingServerNotice
        show={useSlowLoading(
          (loadingWorkspaces || loading) && !workspaceError && !error,
          3000,
        )}
      />

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : workspaceError || error ? (
        <ErrorRetryState
          title="Could not load integrations"
          message={workspaceError ?? error ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadIntegrations();
            }
          }}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const badge = STATUS_BADGE[item.status];
            return (
              <Card key={item.provider} className="flex flex-col justify-between p-5">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border)] bg-[var(--surface-elevated)]">
                        <ProviderIcon icon={item.icon} />
                      </div>
                      <div>
                        <h2 className="text-sm font-medium">{item.name}</h2>
                        <p className="text-[11px] text-[var(--text-muted)]">{item.category}</p>
                      </div>
                    </div>
                    <Badge tone={badge.tone}>
                      {item.status === 'CONNECTED' && <CheckCircle2 className="mr-1 h-3 w-3" />}
                      {badge.label}
                    </Badge>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    {item.description}
                  </p>
                  {item.operations.length > 0 && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {`${item.operations.length} ${item.operations.length === 1 ? 'operation' : 'operations'} • ${item.rateLimit.requestsPerMinute} rpm`}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                  {item.status === 'COMING_SOON' ? (
                    <span className="text-[11px] text-[var(--text-muted)]">Planned connector</span>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="outline" onClick={() => setSelected(item)}>
                          Details &amp; Docs
                        </Button>
                        {item.credentialCount > 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={verifying === item.provider}
                            onClick={() => void handleVerify(item.provider)}
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${verifying === item.provider ? 'animate-spin' : ''}`}
                            />
                          </Button>
                        )}
                      </div>
                      <Link href={`/credentials?provider=${item.provider}`}>
                        <Button size="sm">
                          {item.credentialCount > 0 ? 'Manage' : 'Connect'}
                        </Button>
                      </Link>
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Integration Details & Setup Documentation Modal */}
      <Dialog
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? `${selected.name} Integration` : 'Integration Details'}
        description={selected?.description}
      >
        {selected && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap gap-2">
              <Badge tone="neutral">Category: {selected.category}</Badge>
              <Badge tone="neutral">Auth: {selected.authMethods.join(', ')}</Badge>
              <Badge tone="neutral">Rate limit: {selected.rateLimit.requestsPerMinute}/min</Badge>
            </div>

            {selected.oauthScopes.length > 0 && (
              <div>
                <p className="mb-1 font-medium">Required OAuth Scopes</p>
                <div className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2 font-mono text-[11px]">
                  {selected.oauthScopes.join(' ')}
                </div>
              </div>
            )}

            {selected.operations.length > 0 && (
              <div>
                <p className="mb-1.5 font-medium">Supported Operations ({selected.operations.length})</p>
                <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                  {selected.operations.map((op) => (
                    <div
                      key={op.nodeType}
                      className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{op.name}</span>
                        <code className="text-[10px] text-violet-400">{op.nodeType}</code>
                      </div>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{op.description}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {selected.setupSteps.length > 0 && (
              <div>
                <p className="mb-1 font-medium">Setup Instructions</p>
                <ol className="list-inside list-decimal space-y-1 text-[var(--text-muted)]">
                  {selected.setupSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
              {selected.authMethods.includes('oauth2') && selected.oauthConfigured && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleStartOAuth(selected.provider)}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Connect with OAuth
                </Button>
              )}
              <Link href={`/credentials?provider=${selected.provider}`}>
                <Button size="sm">Open Credentials</Button>
              </Link>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

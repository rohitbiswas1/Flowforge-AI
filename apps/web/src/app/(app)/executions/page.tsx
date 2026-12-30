'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Activity, ExternalLink, RotateCcw, Search, Square } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface ExecutionRecord {
  id: string;
  status: 'QUEUED' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | 'TIMED_OUT';
  triggerType: string;
  isSimulation?: boolean;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  workflow: { id: string; name: string };
  _count?: { nodeExecutions: number };
}

function statusTone(status: ExecutionRecord['status']) {
  switch (status) {
    case 'SUCCESS':
      return 'emerald' as const;
    case 'FAILED':
    case 'TIMED_OUT':
      return 'rose' as const;
    case 'RUNNING':
    case 'QUEUED':
      return 'violet' as const;
    default:
      return 'neutral' as const;
  }
}

export default function ExecutionsPage() {
  const router = useRouter();
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    toast,
  } = useApp();
  const [executions, setExecutions] = React.useState<ExecutionRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState('ALL');
  const [runType, setRunType] = React.useState<'all' | 'live' | 'simulation'>('all');

  React.useEffect(() => {
    document.title = 'Executions — FlowForge AI';
  }, []);

  const loadExecutions = React.useCallback(async () => {
    if (!activeWorkspace) {
      if (workspacesInitialized && !loadingWorkspaces) {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (status !== 'ALL') params.set('status', status);
      if (runType !== 'all') params.set('type', runType);

      const res = await fetchWithTimeout(
        `/api/backend/workspaces/${activeWorkspace.id}/executions?${params.toString()}`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load executions.'));
        return;
      }
      const body = (await res.json()) as { executions: ExecutionRecord[] };
      setExecutions(body.executions);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load executions.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized, search, status, runType]);

  React.useEffect(() => {
    void loadExecutions();
  }, [loadExecutions]);

  async function handleCancel(id: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${id}/cancel`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    );
    if (res.ok) {
      toast('Execution cancelled', 'success');
      await loadExecutions();
    } else {
      toast('Failed to cancel execution', 'error');
    }
  }

  async function handleRetry(id: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/executions/${id}/retry`,
      { method: 'POST' },
    );
    if (res.ok) {
      const body = (await res.json()) as { execution: { id: string } };
      toast('Retry execution queued', 'success');
      router.push(`/executions/${body.execution.id}`);
    } else {
      toast('Failed to retry execution', 'error');
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Execution History</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Inspect workflow runs, node-by-node outputs, retries, and live execution status.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            placeholder="Filter by workflow name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-violet-500 focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter execution status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
        >
          <option value="ALL">All statuses</option>
          <option value="QUEUED">Queued</option>
          <option value="RUNNING">Running</option>
          <option value="SUCCESS">Success</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="TIMED_OUT">Timed Out</option>
        </select>
        <div className="flex items-center rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5 text-xs">
          {(
            [
              ['all', 'All'],
              ['live', 'Live Runs'],
              ['simulation', 'Simulations'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setRunType(val)}
              className={`rounded px-2.5 py-1 transition-colors ${
                runType === val
                  ? 'bg-violet-500/20 font-medium text-violet-300'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {label}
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
        <Skeleton className="h-48 w-full" />
      ) : workspaceError || error ? (
        <ErrorRetryState
          title="Could not load executions"
          message={workspaceError ?? error ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadExecutions();
            }
          }}
        />
      ) : executions.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-4 w-4" />}
          title="No executions yet"
          description="Run any workflow from the visual editor to inspect live execution telemetry."
        />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Workflow</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Trigger</th>
                <th className="px-4 py-2.5 font-medium">Nodes</th>
                <th className="px-4 py-2.5 font-medium">Started</th>
                <th className="px-4 py-2.5 font-medium">Duration</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {executions.map((ex) => (
                <tr key={ex.id} className="hover:bg-[var(--surface-elevated)]/40">
                  <td className="px-4 py-3 font-medium">
                    <div className="flex items-center gap-2">
                      <Link href={`/executions/${ex.id}`} className="hover:text-violet-400">
                        {ex.workflow.name}
                      </Link>
                      {ex.isSimulation && <Badge tone="violet">Simulation</Badge>}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={statusTone(ex.status)}>{ex.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">{ex.triggerType}</td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {ex._count?.nodeExecutions ?? 0}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {new Date(ex.startedAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {ex.durationMs !== null ? `${ex.durationMs} ms` : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      {(ex.status === 'QUEUED' || ex.status === 'RUNNING') && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Cancel execution"
                          onClick={() => handleCancel(ex.id)}
                        >
                          <Square className="h-3.5 w-3.5 text-rose-400" />
                        </Button>
                      )}
                      {(ex.status === 'FAILED' || ex.status === 'TIMED_OUT' || ex.status === 'CANCELLED') && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Retry execution"
                          onClick={() => handleRetry(ex.id)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Link href={`/executions/${ex.id}`}>
                        <Button variant="ghost" size="icon" title="Inspect details">
                          <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

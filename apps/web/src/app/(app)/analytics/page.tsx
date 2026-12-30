'use client';

import * as React from 'react';
import { Activity, AlertTriangle, BarChart3, Clock, Cpu, Database } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface AnalyticsData {
  generatedAt: string;
  totals: {
    totalExecutions: number;
    simulationExecutions: number;
    successCount: number;
    failureCount: number;
    cancelledCount: number;
    successRate: number | null;
    failureRate: number | null;
  };
  duration: {
    avgMs: number | null;
    medianMs: number | null;
    p95Ms: number | null;
  };
  records: {
    fetched: number;
    processed: number;
    inserted: number;
    skipped: number;
    failed: number;
  };
  aiUsage: {
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    isEstimate: true;
    pricingNote: string;
  };
  perNodePerformance: Array<{
    nodeType: string;
    runs: number;
    failures: number;
    failureRate: number;
    avgDurationMs: number;
  }>;
  integrationReliability: Array<{
    provider: string;
    runs: number;
    successes: number;
    failures: number;
    reliabilityPercent: number;
  }>;
  frequentlyFailingNodes: Array<{
    nodeType: string;
    nodeKey: string;
    failureCount: number;
    lastError: string | null;
  }>;
  trends: Array<{
    date: string;
    total: number;
    success: number;
    failed: number;
  }>;
}

export default function AnalyticsPage() {
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
  } = useApp();
  const [data, setData] = React.useState<AnalyticsData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [days, setDays] = React.useState<'7' | '30' | '90' | 'all'>('30');
  const [workflowFilter, setWorkflowFilter] = React.useState('');
  const [workflowsList, setWorkflowsList] = React.useState<Array<{ id: string; name: string }>>([]);

  React.useEffect(() => {
    document.title = 'Analytics — FlowForge AI';
  }, []);

  React.useEffect(() => {
    if (!activeWorkspace) return;
    fetchWithTimeout(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows?sortBy=updatedAt&sortOrder=desc`,
      { cache: 'no-store' },
      10000,
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { workflows?: Array<{ id: string; name: string }> } | null) => {
        if (body?.workflows) setWorkflowsList(body.workflows);
      })
      .catch(() => {});
  }, [activeWorkspace]);

  const loadAnalytics = React.useCallback(async () => {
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
      if (days !== 'all') params.set('days', days);
      if (workflowFilter) params.set('workflowId', workflowFilter);
      const qs = params.toString();
      const res = await fetchWithTimeout(
        `/api/backend/workspaces/${activeWorkspace.id}/dashboard/analytics${qs ? `?${qs}` : ''}`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load analytics.'));
        return;
      }
      const d = (await res.json()) as { analytics?: AnalyticsData };
      setData(d?.analytics ?? null);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load analytics.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized, days, workflowFilter]);

  React.useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const maxTrendTotal = Math.max(1, ...(data?.trends.map((t) => t.total) ?? [1]));
  const isSlowLoading = useSlowLoading(
    (loadingWorkspaces || loading) && !workspaceError && !error,
    3000,
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Execution Analytics</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Real-time metrics computed from persisted executions, node telemetry, and AI audit logs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Date range"
            value={days}
            onChange={(e) => setDays(e.target.value as '7' | '30' | '90' | 'all')}
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
          >
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="all">All time</option>
          </select>
          <select
            aria-label="Filter analytics by workflow"
            value={workflowFilter}
            onChange={(e) => setWorkflowFilter(e.target.value)}
            className="h-8 max-w-[200px] rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
          >
            <option value="">All workflows</option>
            {workflowsList.map((wf) => (
              <option key={wf.id} value={wf.id}>
                {wf.name}
              </option>
            ))}
          </select>
          {data && (
            <Badge tone="neutral">{`Simulations excluded: ${data.totals.simulationExecutions}`}</Badge>
          )}
        </div>
      </div>

      <WakingServerNotice show={isSlowLoading} />

      {/* Top KPI Grid (hidden on load failure so stale zeros aren't shown) */}
      {(loading || data) && !(workspaceError || error) && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          {
            label: 'Total Live Executions',
            value: data?.totals.totalExecutions ?? 0,
            sub: `${data?.totals.successCount ?? 0} passed • ${data?.totals.failureCount ?? 0} failed`,
            icon: Activity,
          },
          {
            label: 'Success / Failure Rate',
            value:
              data?.totals.successRate !== null && data?.totals.successRate !== undefined
                ? `${data.totals.successRate}%`
                : 'N/A',
            sub:
              data?.totals.failureRate !== null && data?.totals.failureRate !== undefined
                ? `Failure rate: ${data.totals.failureRate}%`
                : 'No runs yet',
            icon: BarChart3,
          },
          {
            label: 'Latency (Avg / Med / P95)',
            value: data?.duration.avgMs !== null && data?.duration.avgMs !== undefined ? `${data.duration.avgMs} ms` : 'N/A',
            sub: `Med: ${data?.duration.medianMs ?? '-'} ms • P95: ${data?.duration.p95Ms ?? '-'} ms`,
            icon: Clock,
          },
          {
            label: 'AI Tokens & Est. Cost',
            value: data ? data.aiUsage.totalTokens.toLocaleString() : '0',
            sub: data ? `~$${data.aiUsage.estimatedCostUsd.toFixed(5)} (estimate)` : '$0.00',
            icon: Cpu,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label} className="p-4">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>{item.label}</span>
                <Icon className="h-3.5 w-3.5" />
              </div>
              {loading ? (
                <Skeleton className="mt-2 h-7 w-20" />
              ) : (
                <>
                  <p className="mt-1 text-2xl font-semibold">{item.value}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.sub}</p>
                </>
              )}
            </Card>
          );
        })}
        </div>
      )}

      {!loading && (workspaceError || error) ? (
        <ErrorRetryState
          title="Could not load analytics"
          message={workspaceError ?? error ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadAnalytics();
            }
          }}
        />
      ) : !loading && (data?.totals.totalExecutions ?? 0) === 0 ? (
        <EmptyState
          icon={<BarChart3 className="h-4 w-4" />}
          title="No live execution telemetry yet"
          description="Run a workflow to populate duration percentiles, record throughput, integration reliability, and token cost metrics."
        />
      ) : (
        data && (
          <>
            {/* Record Throughput & Trends */}
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-4">
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <Database className="h-4 w-4 text-violet-400" />
                  Record Processing Metrics
                </div>
                <div className="mt-3 grid grid-cols-5 gap-2 text-center text-xs">
                  {(
                    [
                      ['Fetched', data.records.fetched, 'text-[var(--text)]'],
                      ['Processed', data.records.processed, 'text-blue-400'],
                      ['Inserted', data.records.inserted, 'text-emerald-400'],
                      ['Skipped', data.records.skipped, 'text-amber-400'],
                      ['Failed', data.records.failed, 'text-rose-400'],
                    ] as const
                  ).map(([label, val, cls]) => (
                    <div
                      key={label}
                      className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5"
                    >
                      <p className="text-[10px] text-[var(--text-muted)]">{label}</p>
                      <p className={`mt-1 text-base font-semibold ${cls}`}>{val}</p>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-[11px] text-[var(--text-muted)]">
                  {data.aiUsage.pricingNote}
                </p>
              </Card>

              <Card className="p-4">
                <p className="text-xs font-semibold">Execution Trend (Recent Days)</p>
                <div className="mt-3 flex h-28 items-end gap-2">
                  {data.trends.map((t) => {
                    const heightPct = Math.max(8, Math.round((t.total / maxTrendTotal) * 100));
                    return (
                      <div key={t.date} className="flex flex-1 flex-col items-center gap-1">
                        <div
                          className="w-full max-w-[28px] rounded-t bg-violet-500/80"
                          style={{ height: `${heightPct}%` }}
                          title={`${t.date}: ${t.success} success, ${t.failed} failed`}
                        />
                        <span className="text-[9px] text-[var(--text-muted)]">
                          {t.date.slice(5)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>

            {/* Integration Reliability & Frequently Failing Nodes */}
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-4">
                <p className="text-xs font-semibold">Integration Reliability</p>
                {data.integrationReliability.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">No integration runs recorded.</p>
                ) : (
                  <div className="mt-3 space-y-2 text-xs">
                    {data.integrationReliability.map((ir) => (
                      <div
                        key={ir.provider}
                        className="flex items-center justify-between rounded border border-[var(--border)] px-3 py-2"
                      >
                        <span className="font-medium">{ir.provider}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {ir.successes}/{ir.runs} runs
                          </span>
                          <Badge tone={ir.reliabilityPercent >= 90 ? 'emerald' : 'amber'}>
                            {ir.reliabilityPercent}%
                          </Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  Frequently Failing Nodes
                </div>
                {data.frequentlyFailingNodes.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">No node failures recorded.</p>
                ) : (
                  <div className="mt-3 space-y-2 text-xs">
                    {data.frequentlyFailingNodes.map((fn) => (
                      <div
                        key={`${fn.nodeType}-${fn.nodeKey}`}
                        className="rounded border border-[var(--border)] px-3 py-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium">
                            {fn.nodeType} ({fn.nodeKey})
                          </span>
                          <Badge tone="rose">{fn.failureCount} failures</Badge>
                        </div>
                        {fn.lastError && (
                          <p className="mt-1 truncate text-[11px] text-[var(--text-muted)]">
                            {fn.lastError}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Per-node Performance */}
            <Card className="p-4">
              <p className="text-xs font-semibold">Per-Node Performance</p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                      <th className="py-2 pr-4 font-medium">Node Type</th>
                      <th className="py-2 pr-4 font-medium">Runs</th>
                      <th className="py-2 pr-4 font-medium">Failures</th>
                      <th className="py-2 pr-4 font-medium">Failure Rate</th>
                      <th className="py-2 font-medium">Avg Duration</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.perNodePerformance.map((np) => (
                      <tr key={np.nodeType} className="border-b border-[var(--border)]/50">
                        <td className="py-2 pr-4 font-mono text-[11px]">{np.nodeType}</td>
                        <td className="py-2 pr-4">{np.runs}</td>
                        <td className="py-2 pr-4">{np.failures}</td>
                        <td className="py-2 pr-4">{np.failureRate}%</td>
                        <td className="py-2">{np.avgDurationMs} ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )
      )}
    </div>
  );
}

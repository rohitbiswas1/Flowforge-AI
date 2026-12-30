'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  LayoutTemplate,
  Plus,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react';
import { AiWorkflowModal, type AiProposal } from '@/components/ai/ai-workflow-modal';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface DashboardData {
  stats: {
    totalWorkflows: number;
    activeWorkflows: number;
    totalExecutions: number;
    completedExecutions: number;
    successRate: number | null;
  };
  recentWorkflows: Array<{
    id: string;
    name: string;
    status: string;
    updatedAt: string;
    privacyMode: boolean;
  }>;
  recentExecutions: Array<{
    id: string;
    status: string;
    startedAt: string;
    durationMs: number | null;
    workflow: { id: string; name: string };
  }>;
  quickTemplates: Array<{
    id: string;
    slug: string;
    title: string;
    description: string;
    category: string;
  }>;
  checklist: {
    hasCreatedWorkflow: boolean;
    hasAddedCredential: boolean;
    hasRunExecution: boolean;
  };
  alerts?: Array<{
    id: string;
    workflowId?: string | null;
    type: string;
    severity: string;
    title: string;
    message: string;
    createdAt: string;
  }>;
}

export default function DashboardPage() {
  const router = useRouter();
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    toast,
  } = useApp();
  const [data, setData] = React.useState<DashboardData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [aiOpen, setAiOpen] = React.useState(false);

  React.useEffect(() => {
    document.title = 'Dashboard — FlowForge AI';
  }, []);

  const loadDashboard = React.useCallback(async () => {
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
        `/api/backend/workspaces/${activeWorkspace.id}/dashboard`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load dashboard overview.'));
        return;
      }
      setData((await res.json()) as DashboardData);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load dashboard overview.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized]);

  React.useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  React.useEffect(() => {
    const onFocus = () => {
      if (activeWorkspace && document.visibilityState !== 'hidden') {
        void loadDashboard();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [activeWorkspace, loadDashboard]);

  async function dismissAlert(alertId: string) {
    if (!activeWorkspace) return;
    setData((prev) =>
      prev ? { ...prev, alerts: (prev.alerts ?? []).filter((a) => a.id !== alertId) } : prev,
    );
    await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/dashboard/alerts/${alertId}/dismiss`,
      { method: 'POST' },
    ).catch(() => {});
  }

  async function useQuickTemplate(templateId: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/templates/workspaces/${activeWorkspace.id}/use/${templateId}`,
      { method: 'POST' },
    );
    if (!res.ok) {
      toast('Failed to create workflow from template', 'error');
      return;
    }
    const body = (await res.json()) as { workflow: { id: string } };
    toast('Draft workflow created from template', 'success');
    router.push(`/workflows/${body.workflow.id}/editor`);
  }

  const noWorkspaceFound = workspacesInitialized && !loadingWorkspaces && !activeWorkspace && !workspaceError;
  const isInitialLoading =
    (loadingWorkspaces && !workspacesInitialized) ||
    (loading && !data && !workspaceError && !error && !noWorkspaceFound);
  const showWakingBanner = useSlowLoading(isInitialLoading || (loading && !workspaceError && !error), 3000);
  const activeError =
    workspaceError ?? error ?? (noWorkspaceFound ? 'No active workspace found for your account.' : null);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Overview</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {`Workspace summary for ${activeWorkspace?.name ?? (activeError ? 'unavailable workspace' : 'loading workspace...')}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => setAiOpen(true)}>
            <Sparkles className="h-3.5 w-3.5" /> Generate with AI
          </Button>
          <Link href="/workflows">
            <Button variant="outline" size="sm">
              Manage workflows <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </div>
      </div>

      <WakingServerNotice show={showWakingBanner} />

      {activeError && !isInitialLoading && (
        <ErrorRetryState
          title="Could not load dashboard"
          message={activeError}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError || noWorkspaceFound) {
              void refreshWorkspaces();
            } else {
              void loadDashboard();
            }
          }}
        />
      )}

      {data?.alerts && data.alerts.length > 0 && (
        <div className="space-y-2">
          {data.alerts.map((alert) => (
            <div
              key={alert.id}
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
            >
              <div className="flex min-w-0 flex-1 items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div className="min-w-0 space-y-0.5">
                  <p className="font-semibold text-amber-100">{alert.title}</p>
                  <p className="text-[11px] leading-relaxed text-amber-200/90">{alert.message}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {alert.workflowId && (
                  <Link href={`/workflows/${alert.workflowId}/editor`}>
                    <Button size="sm" variant="outline">
                      Open Workflow
                    </Button>
                  </Link>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label="Dismiss notification"
                  title="Dismiss notification"
                  onClick={() => void dismissAlert(alert.id)}
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {(isInitialLoading || data) && (
        <>
          {/* Metrics */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Workflows', value: data?.stats.totalWorkflows ?? 0 },
              { label: 'Active Workflows', value: data?.stats.activeWorkflows ?? 0 },
              { label: 'Total Executions', value: data?.stats.totalExecutions ?? 0 },
              {
                label: 'Success Rate',
                value:
                  data?.stats.successRate !== null && data?.stats.successRate !== undefined
                    ? `${data.stats.successRate}%`
                    : 'N/A',
              },
            ].map((stat) => (
              <Card key={stat.label} className="p-4">
                <p className="text-xs text-[var(--text-muted)]">{stat.label}</p>
                {isInitialLoading ? (
                  <Skeleton className="mt-2 h-7 w-20" />
                ) : (
                  <p className="mt-1 text-2xl font-semibold tracking-tight">{stat.value}</p>
                )}
              </Card>
            ))}
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            {/* Recent Workflows */}
            <Card className="p-5 lg:col-span-2">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-medium">Recent Workflows</h2>
                <Link href="/workflows" className="text-xs text-violet-400 hover:underline">
                  View all
                </Link>
              </div>
              {isInitialLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : data && data.recentWorkflows.length > 0 ? (
                <div className="divide-y divide-[var(--border)]">
                  {data.recentWorkflows.map((wf) => (
                    <Link
                      key={wf.id}
                      href={`/workflows/${wf.id}/editor`}
                      className="flex items-center justify-between py-3 hover:opacity-85"
                    >
                      <div>
                        <p className="text-xs font-medium">{wf.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Updated {new Date(wf.updatedAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {wf.privacyMode && <Badge tone="violet">Privacy</Badge>}
                        <Badge tone={wf.status === 'ACTIVE' ? 'emerald' : 'neutral'}>{wf.status}</Badge>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Workflow className="h-4 w-4" />}
                  title="No workflows yet"
                  description="Create a blank draft or start from a template."
                  action={
                    <Link href="/templates">
                      <Button size="sm" variant="outline">
                        <Plus className="h-3.5 w-3.5" /> Browse templates
                      </Button>
                    </Link>
                  }
                />
              )}
            </Card>

            {/* Getting Started Checklist */}
            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-medium">Getting Started</h2>
                <Link href="/guide" className="text-xs text-violet-400 hover:underline">
                  How to Use →
                </Link>
              </div>
              <div className="space-y-3 text-xs">
                {[
                  {
                    done: data?.checklist.hasAddedCredential ?? false,
                    label: 'Connect your first credential (Google, GitHub, Gemini)',
                    href: '/credentials',
                    guideHref: '/guide#credentials',
                  },
                  {
                    done: data?.checklist.hasCreatedWorkflow ?? false,
                    label: 'Generate or create your first workflow',
                    href: '/workflows',
                    guideHref: '/guide#getting-started',
                  },
                  {
                    done: data?.checklist.hasRunExecution ?? false,
                    label: 'Run your workflow and inspect logs',
                    href: '/executions',
                    guideHref: '/guide#running',
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="flex items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2.5 hover:border-violet-500/40"
                  >
                    <Link href={item.href} className="flex min-w-0 flex-1 items-center gap-2.5">
                      {item.done ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : (
                        <Circle className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <span className={item.done ? 'line-through text-[var(--text-muted)]' : 'truncate'}>
                        {item.label}
                      </span>
                    </Link>
                    <Link
                      href={item.guideHref}
                      className="shrink-0 text-[11px] font-medium text-violet-400 hover:underline"
                    >
                      Guide
                    </Link>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Recent Executions & Quick-Start Templates */}
          <div className={`grid gap-6 ${data && data.quickTemplates.length > 0 ? 'lg:grid-cols-2' : ''}`}>
            <Card className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-medium">Recent Executions</h2>
                <Link href="/executions" className="text-xs text-violet-400 hover:underline">
                  History
                </Link>
              </div>
              {isInitialLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-10 w-full" />
                  <Skeleton className="h-10 w-full" />
                </div>
              ) : data && data.recentExecutions.length > 0 ? (
                <div className="divide-y divide-[var(--border)]">
                  {data.recentExecutions.map((ex) => (
                    <div key={ex.id} className="flex items-center justify-between py-2.5 text-xs">
                      <span>{ex.workflow.name}</span>
                      <Badge>{ex.status}</Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Activity className="h-4 w-4" />}
                  title="No executions recorded"
                  description="Execution history will appear here once you run a workflow."
                />
              )}
            </Card>

            {data && data.quickTemplates.length > 0 && (
              <Card className="p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="text-sm font-medium">Quick-Start Templates</h2>
                  <Link href="/templates" className="text-xs text-violet-400 hover:underline">
                    All templates
                  </Link>
                </div>
                <div className="space-y-2.5">
                  {data.quickTemplates.map((tpl) => (
                    <div
                      key={tpl.id}
                      className="flex items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium">{tpl.title}</p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">{tpl.category}</p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => useQuickTemplate(tpl.id)}>
                        <LayoutTemplate className="h-3.5 w-3.5" /> Use
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        </>
      )}

      <AiWorkflowModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        mode="generate"
        onApply={async (proposal: AiProposal, promptText: string) => {
          if (!activeWorkspace) return;
          const res = await fetchWithTimeout(
            `/api/backend/workspaces/${activeWorkspace.id}/ai/approve-draft`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                graph: proposal.graph,
                promptSummary: promptText.slice(0, 200),
              }),
            },
            15000,
          );
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
            throw new Error(errBody.error?.message || 'Failed to save draft');
          }
          const body = (await res.json()) as { workflow: { id: string } };
          toast('AI workflow saved as draft', 'success');
          await loadDashboard();
          router.refresh();
          return { workflowId: body.workflow.id };
        }}
      />
    </div>
  );
}

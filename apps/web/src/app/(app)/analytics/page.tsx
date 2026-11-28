'use client';

import * as React from 'react';
import { BarChart3 } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';

interface StatsResponse {
  stats: {
    totalWorkflows: number;
    activeWorkflows: number;
    totalExecutions: number;
    completedExecutions: number;
    successRate: number | null;
  };
}

export default function AnalyticsPage() {
  const { activeWorkspace } = useApp();
  const [stats, setStats] = React.useState<StatsResponse['stats'] | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!activeWorkspace) return;
    setLoading(true);
    fetch(`/api/backend/workspaces/${activeWorkspace.id}/dashboard`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: StatsResponse | null) => setStats(d?.stats ?? null))
      .finally(() => setLoading(false));
  }, [activeWorkspace]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Analytics</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Workspace metrics computed from real persisted workflow and execution records.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          { label: 'Total Workflows', value: stats?.totalWorkflows ?? 0 },
          { label: 'Active Workflows', value: stats?.activeWorkflows ?? 0 },
          { label: 'Total Executions', value: stats?.totalExecutions ?? 0 },
          {
            label: 'Success Rate',
            value:
              stats?.successRate !== null && stats?.successRate !== undefined
                ? `${stats.successRate}%`
                : 'Unavailable',
          },
        ].map((item) => (
          <Card key={item.label} className="p-4">
            <p className="text-xs text-[var(--text-muted)]">{item.label}</p>
            {loading ? (
              <Skeleton className="mt-2 h-7 w-16" />
            ) : (
              <p className="mt-1 text-2xl font-semibold">{item.value}</p>
            )}
          </Card>
        ))}
      </div>

      {!loading && (stats?.totalExecutions ?? 0) === 0 && (
        <EmptyState
          icon={<BarChart3 className="h-4 w-4" />}
          title="No execution telemetry yet"
          description="Detailed throughput, latency, and token cost charts will appear once executions run in Phase 4."
        />
      )}
    </div>
  );
}

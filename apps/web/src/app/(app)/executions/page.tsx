'use client';

import * as React from 'react';
import { Activity, Search } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';

interface ExecutionRecord {
  id: string;
  status: string;
  triggerType: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  errorMessage: string | null;
  workflow: { id: string; name: string };
}

export default function ExecutionsPage() {
  const { activeWorkspace } = useApp();
  const [executions, setExecutions] = React.useState<ExecutionRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState('');
  const [status, setStatus] = React.useState('ALL');

  React.useEffect(() => {
    if (!activeWorkspace) return;
    setLoading(true);
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (status !== 'ALL') params.set('status', status);

    fetch(`/api/backend/workspaces/${activeWorkspace.id}/executions?${params.toString()}`, {
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : { executions: [] }))
      .then((d: { executions: ExecutionRecord[] }) => setExecutions(d.executions))
      .finally(() => setLoading(false));
  }, [activeWorkspace, search, status]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Execution History</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Real persisted execution logs. Workflow execution engine arrives in Phase 4.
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
          <option value="PENDING">Pending</option>
          <option value="RUNNING">Running</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {loading ? (
        <Skeleton className="h-48 w-full" />
      ) : executions.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-4 w-4" />}
          title="No executions yet"
          description="No workflow runs have been recorded in this workspace yet. Live execution runs will be enabled in Phase 4."
        />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Workflow</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Trigger</th>
                <th className="px-4 py-2.5 font-medium">Started</th>
                <th className="px-4 py-2.5 font-medium">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {executions.map((ex) => (
                <tr key={ex.id}>
                  <td className="px-4 py-3 font-medium">{ex.workflow.name}</td>
                  <td className="px-4 py-3">
                    <Badge>{ex.status}</Badge>
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">{ex.triggerType}</td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {new Date(ex.startedAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {ex.durationMs !== null ? `${ex.durationMs} ms` : '—'}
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

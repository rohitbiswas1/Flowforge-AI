'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, GitBranch, Layers } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';

interface WorkflowDetail {
  id: string;
  name: string;
  description: string | null;
  status: string;
  privacyMode: boolean;
  createdAt: string;
  updatedAt: string;
  versions: Array<{
    id: string;
    version: number;
    changelog: string | null;
    createdAt: string;
    graphJson: { nodes?: unknown[]; edges?: unknown[] };
  }>;
}

export default function WorkflowEditorPlaceholderPage() {
  const params = useParams<{ id: string }>();
  const { activeWorkspace } = useApp();
  const [workflow, setWorkflow] = React.useState<WorkflowDetail | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!activeWorkspace || !params.id) return;
    setLoading(true);
    fetch(`/api/backend/workspaces/${activeWorkspace.id}/workflows/${params.id}`, {
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { workflow?: WorkflowDetail } | null) => {
        setWorkflow(d?.workflow ?? null);
      })
      .finally(() => setLoading(false));
  }, [activeWorkspace, params.id]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!workflow) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <p className="text-sm text-[var(--text-muted)]">Workflow not found in this workspace.</p>
        <Link href="/workflows">
          <Button variant="outline" size="sm">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to workflows
          </Button>
        </Link>
      </div>
    );
  }

  const latestVersion = workflow.versions[0];
  const nodeCount = Array.isArray(latestVersion?.graphJson?.nodes)
    ? latestVersion.graphJson.nodes.length
    : 0;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/workflows">
            <Button variant="ghost" size="icon" aria-label="Back to workflows">
              <ArrowLeft className="h-4 w-4" />
            </Button>
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">{workflow.name}</h1>
              <Badge>{workflow.status}</Badge>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              {workflow.description || 'No description'}
            </p>
          </div>
        </div>
        <Badge tone="violet">Visual Editor • Phase 3</Badge>
      </div>

      <Card className="p-8 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] text-violet-400">
          <Layers className="h-5 w-5" />
        </div>
        <h2 className="text-base font-medium">Visual Workflow Canvas Coming in Phase 3</h2>
        <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
          This route is reserved for the React Flow drag-and-drop DAG editor. Execution and
          activation will be enabled once the custom DAG engine is implemented in Phase 4.
        </p>
        <div className="mt-6 inline-flex flex-wrap justify-center gap-4 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-4 py-2.5 text-xs">
          <span>Workflow ID: {workflow.id.slice(0, 8)}…</span>
          <span>Latest Version: v{latestVersion?.version ?? 1}</span>
          <span>Nodes in Snapshot: {nodeCount}</span>
          <span>Privacy Mode: {workflow.privacyMode ? 'Enabled' : 'Disabled'}</span>
        </div>
      </Card>

      <Card className="p-5">
        <div className="mb-3 flex items-center gap-2">
          <GitBranch className="h-4 w-4 text-violet-400" />
          <h3 className="text-sm font-medium">Version History</h3>
        </div>
        <div className="divide-y divide-[var(--border)]">
          {workflow.versions.map((v) => (
            <div key={v.id} className="flex items-center justify-between py-2.5 text-xs">
              <div>
                <span className="font-medium">v{v.version}</span>
                <span className="ml-2 text-[var(--text-muted)]">
                  {v.changelog || 'Snapshot'}
                </span>
              </div>
              <span className="text-[var(--text-muted)]">
                {new Date(v.createdAt).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

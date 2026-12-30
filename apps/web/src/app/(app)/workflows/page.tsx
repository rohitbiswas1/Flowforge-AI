'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Archive,
  Copy,
  Edit3,
  LayoutGrid,
  List,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Workflow as WorkflowIcon,
} from 'lucide-react';
import { AiWorkflowModal, type AiProposal } from '@/components/ai/ai-workflow-modal';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { Input } from '@/components/ui/input';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface WorkflowRecord {
  id: string;
  name: string;
  description: string | null;
  status: 'DRAFT' | 'ACTIVE' | 'INACTIVE' | 'ARCHIVED';
  privacyMode: boolean;
  createdAt: string;
  updatedAt: string;
  _count: { versions: number; executions: number };
}

export default function WorkflowsPage() {
  const router = useRouter();
  const {
    activeWorkspace,
    loadingWorkspaces,
    workspacesInitialized,
    workspaceError,
    refreshWorkspaces,
    toast,
  } = useApp();

  const [workflows, setWorkflows] = React.useState<WorkflowRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('ALL');
  const [sortBy, setSortBy] = React.useState<'updatedAt' | 'createdAt'>('updatedAt');
  const [viewMode, setViewMode] = React.useState<'grid' | 'list'>('grid');

  const [createOpen, setCreateOpen] = React.useState(false);
  const [aiOpen, setAiOpen] = React.useState(false);
  const [createName, setCreateName] = React.useState('');
  const [createDesc, setCreateDesc] = React.useState('');

  const [editTarget, setEditTarget] = React.useState<WorkflowRecord | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editDesc, setEditDesc] = React.useState('');

  const [deleteTarget, setDeleteTarget] = React.useState<WorkflowRecord | null>(null);

  React.useEffect(() => {
    document.title = 'Workflows — FlowForge AI';
  }, []);

  const loadWorkflows = React.useCallback(async () => {
    if (!activeWorkspace) {
      if (workspacesInitialized && !loadingWorkspaces) {
        setLoading(false);
      }
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ sortBy, sortOrder: 'desc' });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter !== 'ALL') params.set('status', statusFilter);

      const res = await fetchWithTimeout(
        `/api/backend/workspaces/${activeWorkspace.id}/workflows?${params.toString()}`,
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load workflows.'));
        return;
      }
      const body = (await res.json()) as { workflows: WorkflowRecord[] };
      setWorkflows(body.workflows);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load workflows.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, loadingWorkspaces, workspacesInitialized, search, statusFilter, sortBy]);

  React.useEffect(() => {
    void loadWorkflows();
  }, [loadWorkflows]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || !createName.trim()) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: createName.trim(),
        description: createDesc.trim() || undefined,
      }),
    });
    if (!res.ok) {
      toast('Failed to create workflow', 'error');
      return;
    }
    const body = (await res.json()) as { workflow: WorkflowRecord };
    setCreateOpen(false);
    setCreateName('');
    setCreateDesc('');
    toast('Workflow created', 'success');
    router.push(`/workflows/${body.workflow.id}/editor`);
  }

  async function handleUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || !editTarget) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${editTarget.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
        }),
      },
    );
    if (!res.ok) {
      toast('Failed to update workflow', 'error');
      return;
    }
    setEditTarget(null);
    toast('Workflow updated', 'success');
    await loadWorkflows();
  }

  async function handleDuplicate(wf: WorkflowRecord) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${wf.id}/duplicate`,
      { method: 'POST' },
    );
    if (!res.ok) {
      toast('Failed to duplicate workflow', 'error');
      return;
    }
    toast('Workflow duplicated', 'success');
    await loadWorkflows();
  }

  async function handleArchive(wf: WorkflowRecord) {
    if (!activeWorkspace) return;
    const nextStatus = wf.status === 'ARCHIVED' ? 'DRAFT' : 'ARCHIVED';
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/workflows/${wf.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (!res.ok) {
      toast('Failed to update status', 'error');
      return;
    }
    toast(nextStatus === 'ARCHIVED' ? 'Workflow archived' : 'Workflow restored to draft', 'success');
    await loadWorkflows();
  }

  async function handleDelete() {
    if (!activeWorkspace || !deleteTarget) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/workflows/${deleteTarget.id}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      toast('Failed to delete workflow', 'error');
      return;
    }
    setDeleteTarget(null);
    toast('Workflow deleted', 'success');
    await loadWorkflows();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Workflows</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {`Create, organize, and version workflows in ${activeWorkspace?.name ?? 'your workspace'}.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAiOpen(true)}>
            <Sparkles className="h-3.5 w-3.5 text-violet-400" /> Generate with AI
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" /> New workflow
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
            <input
              placeholder="Search workflows..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-violet-500 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
          >
            <option value="ALL">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="ARCHIVED">Archived</option>
          </select>

          <select
            aria-label="Sort workflows"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'updatedAt' | 'createdAt')}
            className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
          >
            <option value="updatedAt">Sort: Last modified</option>
            <option value="createdAt">Sort: Created date</option>
          </select>
        </div>

        <div className="flex items-center rounded-md border border-[var(--border)] bg-[var(--surface)] p-0.5">
          <button
            type="button"
            aria-label="Grid view"
            onClick={() => setViewMode('grid')}
            className={`rounded p-1.5 ${viewMode === 'grid' ? 'bg-[var(--surface-elevated)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="List view"
            onClick={() => setViewMode('list')}
            className={`rounded p-1.5 ${viewMode === 'list' ? 'bg-[var(--surface-elevated)] text-[var(--text)]' : 'text-[var(--text-muted)]'}`}
          >
            <List className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Content */}
      <WakingServerNotice
        show={useSlowLoading(
          (loadingWorkspaces || loading) && !workspaceError && !error,
          3000,
        )}
      />

      {loading ? (
        viewMode === 'list' ? (
          <Card className="divide-y divide-[var(--border)]">
            <div className="p-4">
              <Skeleton className="h-10 w-full" />
            </div>
            <div className="p-4">
              <Skeleton className="h-10 w-full" />
            </div>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Skeleton className="h-36 w-full" />
            <Skeleton className="h-36 w-full" />
          </div>
        )
      ) : workspaceError || error ? (
        <ErrorRetryState
          title="Could not load workflows"
          message={workspaceError ?? error ?? 'Request failed.'}
          retrying={loadingWorkspaces || loading}
          onRetry={() => {
            if (workspaceError) {
              void refreshWorkspaces();
            } else {
              void loadWorkflows();
            }
          }}
        />
      ) : workflows.length === 0 ? (
        <EmptyState
          icon={<WorkflowIcon className="h-4 w-4" />}
          title="No workflows found"
          description="Create a new draft workflow or adjust your search and status filters."
          action={
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Create workflow
            </Button>
          }
        />
      ) : viewMode === 'grid' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {workflows.map((wf) => (
            <Card key={wf.id} className="flex flex-col justify-between p-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link
                    href={`/workflows/${wf.id}/editor`}
                    className="text-sm font-medium hover:text-violet-400"
                  >
                    {wf.name}
                  </Link>
                  <Badge tone={wf.status === 'ACTIVE' ? 'emerald' : 'neutral'}>{wf.status}</Badge>
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs text-[var(--text-muted)]">
                  {wf.description || 'No description provided.'}
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3">
                <span className="text-[11px] text-[var(--text-muted)]">
                  v{wf._count.versions} • {new Date(wf.updatedAt).toLocaleDateString()}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Rename or edit workflow"
                    title="Rename / Edit"
                    onClick={() => {
                      setEditTarget(wf);
                      setEditName(wf.name);
                      setEditDesc(wf.description ?? '');
                    }}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Duplicate workflow"
                    title="Duplicate"
                    onClick={() => handleDuplicate(wf)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={wf.status === 'ARCHIVED' ? 'Restore workflow' : 'Archive workflow'}
                    title={wf.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                    onClick={() => handleArchive(wf)}
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete workflow"
                    title="Delete"
                    onClick={() => setDeleteTarget(wf)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="divide-y divide-[var(--border)]">
          {workflows.map((wf) => (
            <div key={wf.id} className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Link
                  href={`/workflows/${wf.id}/editor`}
                  className="text-sm font-medium hover:text-violet-400"
                >
                  {wf.name}
                </Link>
                <p className="truncate text-xs text-[var(--text-muted)]">
                  {`${wf.description || 'No description'} • v${wf._count.versions} • Updated ${new Date(wf.updatedAt).toLocaleDateString()}`}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={wf.status === 'ACTIVE' ? 'emerald' : 'neutral'}>{wf.status}</Badge>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Rename or edit workflow"
                    title="Rename / Edit"
                    onClick={() => {
                      setEditTarget(wf);
                      setEditName(wf.name);
                      setEditDesc(wf.description ?? '');
                    }}
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Duplicate workflow"
                    title="Duplicate"
                    onClick={() => handleDuplicate(wf)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={wf.status === 'ARCHIVED' ? 'Restore workflow' : 'Archive workflow'}
                    title={wf.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                    onClick={() => handleArchive(wf)}
                  >
                    <Archive className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete workflow"
                    title="Delete"
                    onClick={() => setDeleteTarget(wf)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </Card>
      )}

      {/* Create Dialog */}
      <Dialog open={createOpen} onClose={() => setCreateOpen(false)} title="Create Workflow">
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Name"
            placeholder="e.g., GitHub PR Digest"
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            required
          />
          <Input
            label="Description (optional)"
            placeholder="Describe what this workflow automates"
            value={createDesc}
            onChange={(e) => setCreateDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create draft</Button>
          </div>
        </form>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Edit Workflow"
      >
        <form onSubmit={handleUpdate} className="space-y-4">
          <Input
            label="Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />
          <Input
            label="Description"
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditTarget(null)}>
              Cancel
            </Button>
            <Button type="submit">Save changes</Button>
          </div>
        </form>
      </Dialog>

      {/* Delete Confirmation */}
      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Workflow"
        description={`Are you sure you want to permanently delete "${deleteTarget?.name}"?`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            Delete workflow
          </Button>
        </div>
      </Dialog>

      <AiWorkflowModal
        open={aiOpen}
        onClose={() => setAiOpen(false)}
        mode="generate"
        onApply={async (proposal: AiProposal, promptText: string) => {
          if (!activeWorkspace) return;
          const res = await fetch(
            `/api/backend/workspaces/${activeWorkspace.id}/ai/approve-draft`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                graph: proposal.graph,
                promptSummary: promptText.slice(0, 200),
              }),
            },
          );
          if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
            throw new Error(errBody.error?.message || 'Failed to save draft');
          }
          const body = (await res.json()) as { workflow: { id: string } };
          toast('AI workflow saved as draft', 'success');
          await loadWorkflows();
          router.refresh();
          return { workflowId: body.workflow.id };
        }}
      />
    </div>
  );
}

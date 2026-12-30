'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Eye, LayoutTemplate, Plus, Search } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { ErrorRetryState, WakingServerNotice } from '@/components/ui/error-retry';
import { useSlowLoading } from '@/hooks/use-slow-loading';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

interface TemplateNodeSummary {
  id: string;
  label?: string;
  type: string;
  category?: string;
}

interface TemplateRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  requiredIntegrations: string[];
  unimplementedNodes: string[];
  graphJson?: {
    nodes?: TemplateNodeSummary[];
    edges?: Array<{ source: string; target: string }>;
  };
}

export default function TemplatesPage() {
  const router = useRouter();
  const { activeWorkspace, toast } = useApp();
  const [allTemplates, setAllTemplates] = React.useState<TemplateRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [category, setCategory] = React.useState('All');
  const [search, setSearch] = React.useState('');
  const [highlightSlug, setHighlightSlug] = React.useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = React.useState<TemplateRecord | null>(null);

  React.useEffect(() => {
    document.title = 'Templates — FlowForge AI';
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const slug = params.get('highlight');
      if (slug) setHighlightSlug(slug);
    }
  }, []);

  const loadTemplates = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWithTimeout(
        '/api/backend/templates',
        { cache: 'no-store' },
        12000,
      );
      if (!res.ok) {
        setError(await readApiError(res, 'Could not load templates.'));
        return;
      }
      const d = (await res.json()) as { templates: TemplateRecord[] };
      setAllTemplates(d.templates);
    } catch (err) {
      setError((err as Error)?.message || 'Unable to load templates.');
    } finally {
      setLoading(false);
    }
  }, []);

  const availableCategories = React.useMemo(() => {
    const cats = new Set<string>();
    for (const tpl of allTemplates) {
      if (tpl.category) cats.add(tpl.category);
    }
    return ['All', ...Array.from(cats)];
  }, [allTemplates]);

  const templates = React.useMemo(() => {
    const terms = search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return allTemplates.filter((tpl) => {
      if (category !== 'All' && tpl.category !== category) return false;
      if (terms.length === 0) return true;
      const haystack = [
        tpl.title,
        tpl.description,
        tpl.category,
        ...tpl.requiredIntegrations,
      ]
        .join(' ')
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [allTemplates, category, search]);

  React.useEffect(() => {
    if (!highlightSlug || templates.length === 0) return;
    const el = document.getElementById(`tpl-${highlightSlug}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightSlug, templates]);

  React.useEffect(() => {
    void loadTemplates();
  }, [loadTemplates]);

  async function handleUseTemplate(templateId: string) {
    if (!activeWorkspace) return;
    const res = await fetch(
      `/api/backend/templates/workspaces/${activeWorkspace.id}/use/${templateId}`,
      { method: 'POST' },
    );
    if (!res.ok) {
      toast('Failed to create draft from template', 'error');
      return;
    }
    const body = (await res.json()) as { workflow: { id: string } };
    setPreviewTarget(null);
    toast('Draft workflow created from template', 'success');
    router.push(`/workflows/${body.workflow.id}/editor`);
  }

  const showWakingBanner = useSlowLoading(loading && !error, 3000);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Workflow Templates</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Start with a pre-built workflow graph. Templates create a draft workflow in your active
          workspace.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <input
            placeholder="Search templates..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-violet-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {availableCategories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                category === cat
                  ? 'border-violet-500/40 bg-violet-500/10 text-violet-400'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <WakingServerNotice show={showWakingBanner} />

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : error ? (
        <ErrorRetryState
          title="Could not load templates"
          message={error}
          retrying={loading}
          onRetry={() => void loadTemplates()}
        />
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-4 w-4" />}
          title="No matching templates"
          description="Try selecting a different category or clearing your search query."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => {
            const highlighted = highlightSlug === tpl.slug;
            return (
              <Card
                key={tpl.id}
                id={`tpl-${tpl.slug}`}
                className={`flex flex-col justify-between p-5 ${
                  highlighted ? 'border-violet-500 ring-1 ring-violet-500/50' : ''
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-sm font-medium">{tpl.title}</h2>
                    <div className="flex items-center gap-1.5">
                      {highlighted && <Badge tone="violet">Selected</Badge>}
                      <Badge>{tpl.category}</Badge>
                    </div>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    {tpl.description}
                  </p>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {tpl.requiredIntegrations.length > 0
                      ? `Requires: ${tpl.requiredIntegrations.join(', ')}`
                      : 'Requires: None'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => setPreviewTarget(tpl)}>
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </Button>
                    <Button size="sm" onClick={() => handleUseTemplate(tpl.id)}>
                      <Plus className="h-3.5 w-3.5" /> Use template
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        title={previewTarget?.title ?? 'Template Preview'}
        description={previewTarget?.description ?? ''}
      >
        {previewTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="violet">{previewTarget.category}</Badge>
              <span className="text-[var(--text-muted)]">
                {previewTarget.requiredIntegrations.length > 0
                  ? `Credentials needed: ${previewTarget.requiredIntegrations.join(', ')}`
                  : 'No external credentials required'}
              </span>
            </div>

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Workflow Steps ({previewTarget.graphJson?.nodes?.length ?? 0})
              </p>
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {(previewTarget.graphJson?.nodes ?? []).map((node, index) => (
                  <div
                    key={node.id}
                    className="flex items-center justify-between rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-3 py-2"
                  >
                    <span className="font-medium">
                      {`${index + 1}. ${node.label || node.type}`}
                    </span>
                    <Badge>{node.type}</Badge>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-[var(--border)] pt-3">
              <Button variant="ghost" size="sm" onClick={() => setPreviewTarget(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void handleUseTemplate(previewTarget.id)}>
                <Plus className="h-3.5 w-3.5" /> Use template &amp; open editor
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
}

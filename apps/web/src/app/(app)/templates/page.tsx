'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, LayoutTemplate, Plus, Search } from 'lucide-react';
import { TEMPLATE_CATEGORIES } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';

interface TemplateRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  requiredIntegrations: string[];
  unimplementedNodes: string[];
}

export default function TemplatesPage() {
  const router = useRouter();
  const { activeWorkspace, toast } = useApp();
  const [templates, setTemplates] = React.useState<TemplateRecord[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [category, setCategory] = React.useState('All');
  const [search, setSearch] = React.useState('');

  React.useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams();
    if (category !== 'All') params.set('category', category);
    if (search.trim()) params.set('search', search.trim());

    fetch(`/api/backend/templates?${params.toString()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { templates: [] }))
      .then((d: { templates: TemplateRecord[] }) => setTemplates(d.templates))
      .finally(() => setLoading(false));
  }, [category, search]);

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
    toast('Draft workflow created from template', 'success');
    router.push(`/workflows/${body.workflow.id}/editor`);
  }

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
          {['All', ...TEMPLATE_CATEGORIES].map((cat) => (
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

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
          <Skeleton className="h-44 w-full" />
        </div>
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<LayoutTemplate className="h-4 w-4" />}
          title="No matching templates"
          description="Try selecting a different category or clearing your search query."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {templates.map((tpl) => (
            <Card key={tpl.id} className="flex flex-col justify-between p-5">
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-sm font-medium">{tpl.title}</h2>
                  <Badge>{tpl.category}</Badge>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  {tpl.description}
                </p>
                {tpl.unimplementedNodes.length > 0 && (
                  <div className="flex items-start gap-1.5 rounded border border-amber-500/20 bg-amber-500/5 p-2 text-[11px] text-amber-400">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      Node runtime &amp; integrations ({tpl.unimplementedNodes.join(', ')}) arrive
                      in Phases 4–6.
                    </span>
                  </div>
                )}
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3">
                <span className="text-[11px] text-[var(--text-muted)]">
                  Requires: {tpl.requiredIntegrations.join(', ') || 'None'}
                </span>
                <Button size="sm" onClick={() => handleUseTemplate(tpl.id)}>
                  <Plus className="h-3.5 w-3.5" /> Use template
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

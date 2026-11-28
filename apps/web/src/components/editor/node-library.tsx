'use client';

import * as React from 'react';
import { ChevronLeft, ChevronRight, Plus, Search } from 'lucide-react';
import { listNodeDefinitions, type NodeCategory, type NodeDefinition } from '@flowforge/shared';

const CATEGORY_ORDER: Array<{ key: NodeCategory; label: string; dot: string }> = [
  { key: 'trigger', label: 'Triggers', dot: 'bg-amber-400' },
  { key: 'action', label: 'Actions', dot: 'bg-blue-400' },
  { key: 'logic', label: 'Logic', dot: 'bg-violet-400' },
  { key: 'output', label: 'Outputs', dot: 'bg-emerald-400' },
];

export function NodeLibrary({
  collapsed,
  onToggleCollapse,
  recentTypes,
  readOnly,
  onAddNode,
}: {
  collapsed: boolean;
  onToggleCollapse: () => void;
  recentTypes: string[];
  readOnly: boolean;
  onAddNode: (nodeType: string) => void;
}) {
  const [search, setSearch] = React.useState('');
  const allNodes = React.useMemo(() => listNodeDefinitions(), []);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allNodes;
    return allNodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        n.type.toLowerCase().includes(q) ||
        n.description.toLowerCase().includes(q),
    );
  }, [allNodes, search]);

  const recentDefs = React.useMemo(
    () =>
      recentTypes
        .map((t) => allNodes.find((n) => n.type === t))
        .filter((n): n is NodeDefinition => Boolean(n)),
    [allNodes, recentTypes],
  );

  if (collapsed) {
    return (
      <div className="flex w-10 flex-col items-center border-r border-[var(--border)] bg-[var(--surface)] py-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Expand node library"
          className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]">
      <div className="flex items-center justify-between border-b border-[var(--border)] px-3 py-2.5">
        <span className="text-xs font-semibold tracking-tight">Node Library</span>
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Collapse node library"
          className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-[var(--border)] p-2.5">
        <div className="relative">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            placeholder="Search nodes..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 w-full rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] pl-8 pr-2.5 text-xs focus:border-violet-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-2.5">
        {recentDefs.length > 0 && !search.trim() && (
          <div className="space-y-1.5">
            <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Recently Used
            </p>
            {recentDefs.map((def) => (
              <NodeLibraryItem
                key={`recent-${def.type}`}
                def={def}
                dot="bg-zinc-400"
                readOnly={readOnly}
                onAdd={onAddNode}
              />
            ))}
          </div>
        )}

        {CATEGORY_ORDER.map((cat) => {
          const items =
            cat.key === 'action'
              ? filtered.filter((n) => n.category === cat.key && !n.credentialProvider)
              : filtered.filter((n) => n.category === cat.key);
          if (items.length === 0) return null;
          return (
            <div key={cat.key} className="space-y-1.5">
              <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {cat.label}
              </p>
              {items.map((def) => (
                <NodeLibraryItem
                  key={def.type}
                  def={def}
                  dot={cat.dot}
                  readOnly={readOnly}
                  onAdd={onAddNode}
                />
              ))}
            </div>
          );
        })}

        {(['http_api', 'github', 'google_sheets', 'gmail', 'telegram'] as const).map((provider) => {
          const items = filtered.filter((n) => n.credentialProvider === provider);
          if (items.length === 0) return null;
          const labels: Record<string, string> = {
            http_api: 'REST API',
            github: 'GitHub',
            google_sheets: 'Google Sheets',
            gmail: 'Gmail',
            telegram: 'Telegram',
          };
          return (
            <div key={provider} className="space-y-1.5">
              <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-violet-400">
                {labels[provider]}
              </p>
              {items.map((def) => (
                <NodeLibraryItem
                  key={def.type}
                  def={def}
                  dot="bg-violet-400"
                  readOnly={readOnly}
                  onAdd={onAddNode}
                />
              ))}
            </div>
          );
        })}
      </div>
    </aside>
  );
}

function NodeLibraryItem({
  def,
  dot,
  readOnly,
  onAdd,
}: {
  def: NodeDefinition;
  dot: string;
  readOnly: boolean;
  onAdd: (type: string) => void;
}) {
  return (
    <button
      type="button"
      disabled={readOnly}
      draggable={!readOnly}
      onDragStart={(e) => {
        e.dataTransfer.setData('application/flowforge-node', def.type);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => onAdd(def.type)}
      className="group flex w-full items-start justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)]/60 p-2 text-left transition-colors hover:border-violet-500/40 hover:bg-[var(--surface-elevated)] disabled:opacity-50"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
          <span className="truncate text-xs font-medium">{def.name}</span>
        </div>
        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--text-muted)]">
          {def.description}
        </p>
      </div>
      <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] opacity-0 group-hover:opacity-100" />
    </button>
  );
}

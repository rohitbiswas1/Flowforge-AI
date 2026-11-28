'use client';

import * as React from 'react';
import Link from 'next/link';
import { Plug } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';

interface IntegrationItem {
  provider: string;
  name: string;
  description: string;
  category: string;
  authType: string;
  implementedInPhase: string;
  status: 'CONNECTED' | 'NOT_CONNECTED' | 'COMING_SOON' | 'CONFIGURATION_REQUIRED';
  credentialCount: number;
}

const STATUS_BADGE: Record<
  IntegrationItem['status'],
  { label: string; tone: 'emerald' | 'neutral' | 'amber' | 'violet' }
> = {
  CONNECTED: { label: 'Connected', tone: 'emerald' },
  NOT_CONNECTED: { label: 'Not connected', tone: 'neutral' },
  COMING_SOON: { label: 'Coming soon', tone: 'violet' },
  CONFIGURATION_REQUIRED: { label: 'Configuration required', tone: 'amber' },
};

export default function IntegrationsPage() {
  const { activeWorkspace } = useApp();
  const [items, setItems] = React.useState<IntegrationItem[]>([]);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    if (!activeWorkspace) return;
    setLoading(true);
    fetch(`/api/backend/workspaces/${activeWorkspace.id}/integrations`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { integrations: [] }))
      .then((d: { integrations: IntegrationItem[] }) => setItems(d.integrations))
      .finally(() => setLoading(false));
  }, [activeWorkspace]);

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Integrations</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Connect external APIs and services. Integrations are marked connected only after live
            verification.
          </p>
        </div>
        <Link href="/credentials">
          <Button variant="outline" size="sm">
            Manage credentials
          </Button>
        </Link>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
          <Skeleton className="h-36 w-full" />
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const badge = STATUS_BADGE[item.status];
            return (
              <Card key={item.provider} className="flex flex-col justify-between p-5">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Plug className="h-4 w-4 text-violet-400" />
                      <h2 className="text-sm font-medium">{item.name}</h2>
                    </div>
                    <Badge tone={badge.tone}>{badge.label}</Badge>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    {item.description}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-[var(--border)] pt-3 text-[11px] text-[var(--text-muted)]">
                  <span>
                    {item.category} • {item.implementedInPhase}
                  </span>
                  {item.status !== 'COMING_SOON' && (
                    <Link href="/credentials" className="font-medium text-violet-400 hover:underline">
                      {item.credentialCount > 0
                        ? `${item.credentialCount} credential(s)`
                        : 'Add credential'}
                    </Link>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

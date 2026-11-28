'use client';

import * as React from 'react';
import { KeyRound, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { INTEGRATION_CATALOG } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface CredentialItem {
  id: string;
  name: string;
  provider: string;
  maskedPreview: string;
  lastVerifiedAt: string | null;
  createdAt: string;
}

export default function CredentialsPage() {
  const { activeWorkspace, toast } = useApp();
  const [credentials, setCredentials] = React.useState<CredentialItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [addOpen, setAddOpen] = React.useState(false);
  const [name, setName] = React.useState('');
  const [provider, setProvider] = React.useState('http_api');
  const [secret, setSecret] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<CredentialItem | null>(null);

  const loadCredentials = React.useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/credentials`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const body = (await res.json()) as { credentials: CredentialItem[] };
        setCredentials(body.credentials);
      }
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace]);

  React.useEffect(() => {
    void loadCredentials();
  }, [loadCredentials]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), provider, secret }),
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to store credential', 'error');
      return;
    }
    setAddOpen(false);
    setName('');
    setSecret('');
    toast('Credential encrypted and stored', 'success');
    await loadCredentials();
  }

  async function handleDelete() {
    if (!activeWorkspace || !deleteTarget) return;
    const res = await fetch(
      `/api/backend/workspaces/${activeWorkspace.id}/credentials/${deleteTarget.id}`,
      { method: 'DELETE' },
    );
    if (!res.ok) {
      toast('Failed to delete credential', 'error');
      return;
    }
    setDeleteTarget(null);
    toast('Credential deleted', 'success');
    await loadCredentials();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Credentials</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Secrets are encrypted with AES-256-GCM on the server and never returned in plaintext.
          </p>
        </div>
        <Button size="sm" onClick={() => setAddOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Add credential
        </Button>
      </div>

      <div className="flex items-center gap-2 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-400">
        <ShieldCheck className="h-4 w-4 shrink-0" />
        <span>
          Workspace-isolated vault: credentials stored here are accessible only to authorized
          members of {activeWorkspace?.name ?? 'this workspace'}.
        </span>
      </div>

      {loading ? (
        <Skeleton className="h-40 w-full" />
      ) : credentials.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-4 w-4" />}
          title="No credentials stored"
          description="Add an API key or token to prepare your workspace for external integrations."
          action={
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> Add credential
            </Button>
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Name</th>
                <th className="px-4 py-2.5 font-medium">Provider</th>
                <th className="px-4 py-2.5 font-medium">Masked Preview</th>
                <th className="px-4 py-2.5 font-medium">Created</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {credentials.map((cred) => (
                <tr key={cred.id}>
                  <td className="px-4 py-3 font-medium">{cred.name}</td>
                  <td className="px-4 py-3">
                    <Badge>{cred.provider}</Badge>
                  </td>
                  <td className="px-4 py-3 font-mono text-[11px] text-[var(--text-muted)]">
                    {cred.maskedPreview}
                  </td>
                  <td className="px-4 py-3 text-[var(--text-muted)]">
                    {new Date(cred.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Delete ${cred.name}`}
                      onClick={() => setDeleteTarget(cred)}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Dialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Encrypted Credential"
        description="Plaintext values are encrypted immediately and never shown again."
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <Input
            label="Credential Name"
            placeholder="e.g., Production Gemini Key"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <div className="space-y-1.5">
            <label htmlFor="provider" className="block text-xs font-medium text-[var(--text-muted)]">
              Provider
            </label>
            <select
              id="provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm"
            >
              {INTEGRATION_CATALOG.map((item) => (
                <option key={item.provider} value={item.provider}>
                  {item.name}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Secret / API Key"
            type="password"
            placeholder="Paste token or API key"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Encrypt &amp; save</Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Credential"
        description={`Remove "${deleteTarget?.name}" from this workspace?`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteTarget(null)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={handleDelete}>
            Delete credential
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

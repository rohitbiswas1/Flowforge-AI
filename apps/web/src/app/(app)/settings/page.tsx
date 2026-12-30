'use client';

import * as React from 'react';
import { signOut } from 'next-auth/react';
import { AlertTriangle, LogOut, Trash2, UserPlus } from 'lucide-react';
import { normalizeTimezone } from '@flowforge/shared';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { AccountEmailCard } from '@/components/settings/account-email-card';

interface Member {
  id: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';
  user: { id: string; name: string | null; email: string };
}

export default function SettingsPage() {
  const { theme, toggleTheme, activeWorkspace, refreshWorkspaces, setUserTimezone, toast } = useApp();

  const [name, setName] = React.useState('');
  const [timezone, setTimezone] = React.useState('UTC');
  const [wsName, setWsName] = React.useState('');
  const [members, setMembers] = React.useState<Member[]>([]);
  const [inviteEmail, setInviteEmail] = React.useState('');
  const [inviteRole, setInviteRole] = React.useState<'ADMIN' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [deleteWsOpen, setDeleteWsOpen] = React.useState(false);
  const [leaveWsOpen, setLeaveWsOpen] = React.useState(false);
  const [deleteAccountOpen, setDeleteAccountOpen] = React.useState(false);
  const [deleteAccountConfirm, setDeleteAccountConfirm] = React.useState('');
  const [deleteAccountPassword, setDeleteAccountPassword] = React.useState('');
  const [deletingAccount, setDeletingAccount] = React.useState(false);

  React.useEffect(() => {
    document.title = 'Settings — FlowForge AI';
    const browserTz = normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
    setTimezone(browserTz);

    fetch('/api/backend/auth/me', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { user?: { name?: string; timezone?: string } } | null) => {
        if (d?.user?.name) setName(d.user.name);
        if (d?.user?.timezone && d.user.timezone !== 'UTC') {
          setTimezone(normalizeTimezone(d.user.timezone));
        }
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
    if (!activeWorkspace) return;
    setWsName(activeWorkspace.name);
    fetch(`/api/backend/workspaces/${activeWorkspace.id}/members`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { members: [] }))
      .then((d: { members: Member[] }) => setMembers(d.members))
      .catch(() => {});
  }, [activeWorkspace]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const normalizedTz = normalizeTimezone(timezone.trim() || 'UTC');
    const res = await fetch('/api/backend/auth/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), timezone: normalizedTz }),
    });
    if (res.ok) {
      setTimezone(normalizedTz);
      setUserTimezone(normalizedTz);
      toast('Profile preferences saved', 'success');
    } else {
      toast('Failed to save profile', 'error');
    }
  }

  async function renameWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: wsName.trim() }),
    });
    if (res.ok) {
      await refreshWorkspaces();
      toast('Workspace renamed', 'success');
    } else {
      toast('Only Admins or Owners can rename workspaces', 'error');
    }
  }

  async function inviteMember(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || !inviteEmail.trim()) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }),
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to add member', 'error');
      return;
    }
    const body = (await res.json()) as { member: Member };
    setMembers((prev) => [...prev, body.member]);
    setInviteEmail('');
    toast('Member added to workspace', 'success');
  }

  async function deleteWorkspace() {
    if (!activeWorkspace) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Cannot delete workspace', 'error');
      setDeleteWsOpen(false);
      return;
    }
    setDeleteWsOpen(false);
    await refreshWorkspaces();
    toast('Workspace deleted', 'success');
  }

  async function leaveWorkspace() {
    if (!activeWorkspace) return;
    const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/leave`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Cannot leave workspace', 'error');
      setLeaveWsOpen(false);
      return;
    }
    setLeaveWsOpen(false);
    await refreshWorkspaces();
    toast('Left workspace', 'success');
  }

  async function deleteAccount(e: React.FormEvent) {
    e.preventDefault();
    if (deleteAccountConfirm.trim() !== 'DELETE') {
      toast('Type DELETE to confirm permanent account deletion.', 'error');
      return;
    }
    setDeletingAccount(true);
    try {
      const res = await fetch('/api/backend/auth/me', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          confirmation: 'DELETE',
          ...(deleteAccountPassword ? { password: deleteAccountPassword } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        toast(err.error?.message ?? 'Failed to delete account', 'error');
        return;
      }
      toast('Your account has been permanently deleted.', 'default');
      await signOut({ callbackUrl: '/' });
    } finally {
      setDeletingAccount(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Settings</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Manage your profile, appearance, timezone, and workspace permissions.
        </p>
      </div>

      {/* Account & Email Change */}
      <AccountEmailCard />

      {/* User Profile & Timezone */}
      <Card className="p-5">
        <h2 className="mb-4 text-sm font-medium">Profile &amp; Timezone</h2>
        <form onSubmit={saveProfile} className="grid gap-4 sm:grid-cols-2">
          <Input label="Display Name" value={name} onChange={(e) => setName(e.target.value)} />
          <Input
            label="Timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" size="sm">
              Save preferences
            </Button>
          </div>
        </form>
      </Card>

      {/* Appearance */}
      <Card className="flex items-center justify-between p-5">
        <div>
          <h2 className="text-sm font-medium">Appearance</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Current theme: {theme === 'dark' ? 'Dark (Default)' : 'Light'}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={toggleTheme}>
          Switch to {theme === 'dark' ? 'Light' : 'Dark'}
        </Button>
      </Card>

      {/* Workspace Settings & Members */}
      {activeWorkspace && (
        <Card className="space-y-5 p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium">Workspace Settings</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Role: {activeWorkspace.role} • {activeWorkspace.isPersonal ? 'Personal' : 'Team'}
              </p>
            </div>
            {!activeWorkspace.isPersonal && activeWorkspace.role === 'OWNER' && (
              <Button variant="danger" size="sm" onClick={() => setDeleteWsOpen(true)}>
                <Trash2 className="h-3.5 w-3.5" /> Delete workspace
              </Button>
            )}
          </div>

          <form onSubmit={renameWorkspace} className="flex items-end gap-2">
            <div className="flex-1">
              <Input
                label="Workspace Name"
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
              />
            </div>
            <Button type="submit" size="sm">
              Rename
            </Button>
          </form>

          <div className="space-y-3 border-t border-[var(--border)] pt-4">
            <h3 className="text-xs font-medium">Members</h3>
            <div className="divide-y divide-[var(--border)]">
              {members.map((m) => (
                <div key={m.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-medium">{m.user.name ?? m.user.email}</span>
                    <span className="ml-2 text-[var(--text-muted)]">{m.user.email}</span>
                  </div>
                  <Badge>{m.role}</Badge>
                </div>
              ))}
            </div>

            {(activeWorkspace.role === 'OWNER' || activeWorkspace.role === 'ADMIN') && (
              <form onSubmit={inviteMember} className="flex flex-wrap items-end gap-2 pt-2">
                <div className="min-w-[200px] flex-1">
                  <Input
                    label="Add member by email"
                    type="email"
                    placeholder="colleague@example.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                  />
                </div>
                <select
                  aria-label="Member role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as 'ADMIN' | 'EDITOR' | 'VIEWER')}
                  className="h-9 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
                >
                  <option value="ADMIN">Admin</option>
                  <option value="EDITOR">Editor</option>
                  <option value="VIEWER">Viewer</option>
                </select>
                <Button type="submit" size="sm">
                  <UserPlus className="h-3.5 w-3.5" /> Add
                </Button>
              </form>
            )}
          </div>
        </Card>
      )}

      {/* Danger Zone */}
      <Card className="space-y-4 border-rose-500/30 p-5">
        <div className="flex items-center gap-2 text-rose-400">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <h2 className="text-sm font-semibold">Danger Zone</h2>
        </div>

        <div className="space-y-3 text-xs">
          {activeWorkspace && !activeWorkspace.isPersonal && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3">
              <div>
                <p className="font-medium text-[var(--text)]">Leave Workspace</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {`Remove yourself from "${activeWorkspace.name}". Personal workspaces cannot be left.`}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setLeaveWsOpen(true)}>
                <LogOut className="h-3.5 w-3.5" /> Leave workspace
              </Button>
            </div>
          )}

          {activeWorkspace && !activeWorkspace.isPersonal && activeWorkspace.role === 'OWNER' && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-500/20 bg-rose-500/5 p-3">
              <div>
                <p className="font-medium text-[var(--text)]">Delete Workspace</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {`Permanently delete "${activeWorkspace.name}", its workflows, and credentials.`}
                </p>
              </div>
              <Button variant="danger" size="sm" onClick={() => setDeleteWsOpen(true)}>
                <Trash2 className="h-3.5 w-3.5" /> Delete workspace
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rose-500/30 bg-rose-500/10 p-3">
            <div>
              <p className="font-medium text-rose-200">Delete Account</p>
              <p className="text-[11px] text-rose-300/80">
                Permanently delete your account, personal workspace, credentials, and execution history.
              </p>
            </div>
            <Button variant="danger" size="sm" onClick={() => setDeleteAccountOpen(true)}>
              <Trash2 className="h-3.5 w-3.5" /> Delete account
            </Button>
          </div>
        </div>
      </Card>

      <Dialog
        open={leaveWsOpen}
        onClose={() => setLeaveWsOpen(false)}
        title="Leave Workspace"
        description={`Remove your membership from "${activeWorkspace?.name}"? You will lose access to its workflows and credentials.`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setLeaveWsOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={leaveWorkspace}>
            Leave workspace
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={deleteWsOpen}
        onClose={() => setDeleteWsOpen(false)}
        title="Delete Workspace"
        description={`Permanently delete "${activeWorkspace?.name}" and all its workflows and credentials?`}
      >
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDeleteWsOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" onClick={deleteWorkspace}>
            Confirm delete
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={deleteAccountOpen}
        onClose={() => setDeleteAccountOpen(false)}
        title="Delete Your Account Permanently"
        description="This action cannot be undone. Owned workspaces without other owners and all personal workflows will be deleted."
      >
        <form onSubmit={deleteAccount} className="space-y-4">
          <Input
            label="Type DELETE to confirm"
            value={deleteAccountConfirm}
            onChange={(e) => setDeleteAccountConfirm(e.target.value)}
            placeholder="DELETE"
            required
          />
          <Input
            label="Account Password (if you signed up with email/password)"
            type="password"
            autoComplete="current-password"
            value={deleteAccountPassword}
            onChange={(e) => setDeleteAccountPassword(e.target.value)}
            placeholder="Leave blank for OAuth-only accounts"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => setDeleteAccountOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              type="submit"
              disabled={deletingAccount || deleteAccountConfirm.trim() !== 'DELETE'}
            >
              {deletingAccount ? 'Deleting...' : 'Permanently delete account'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

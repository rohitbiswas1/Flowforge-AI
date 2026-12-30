'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { signOut, useSession } from 'next-auth/react';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  ChevronsUpDown,
  Command,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plug,
  Plus,
  Search,
  Settings,
  Sun,
  Workflow,
  X,
} from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Overview', icon: LayoutDashboard },
  { href: '/workflows', label: 'Workflows', icon: Workflow },
  { href: '/executions', label: 'Executions', icon: Activity },
  { href: '/templates', label: 'Templates', icon: LayoutTemplate },
  { href: '/integrations', label: 'Integrations', icon: Plug },
  { href: '/credentials', label: 'Credentials', icon: KeyRound },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/guide', label: 'How to Use', icon: HelpCircle },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/docs', label: 'Help Center', icon: BookOpen },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  const {
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebar,
    workspaces,
    activeWorkspace,
    setActiveWorkspaceId,
    refreshWorkspaces,
    loadingWorkspaces,
    workspaceError,
    toast,
  } = useApp();

  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [wsMenuOpen, setWsMenuOpen] = React.useState(false);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [notifications, setNotifications] = React.useState<
    Array<{
      id: string;
      title: string;
      message: string;
      severity: string;
      executionId?: string | null;
      readAt?: string | null;
      createdAt: string;
    }>
  >([]);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [cmdOpen, setCmdOpen] = React.useState(false);
  const [cmdQuery, setCmdQuery] = React.useState('');

  const [createWsOpen, setCreateWsOpen] = React.useState(false);
  const [newWsName, setNewWsName] = React.useState('');
  const [createWfOpen, setCreateWfOpen] = React.useState(false);
  const [newWfName, setNewWfName] = React.useState('');
  const [newWfDesc, setNewWfDesc] = React.useState('');
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    setMobileOpen(false);
    setWsMenuOpen(false);
    setNotifOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setMobileOpen(false);
        setWsMenuOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const loadNotifications = React.useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/notifications`, {
        cache: 'no-store',
      });
      if (res.ok) {
        const body = (await res.json()) as {
          notifications: typeof notifications;
          unreadCount: number;
        };
        setNotifications(body.notifications ?? []);
        setUnreadCount(body.unreadCount ?? 0);
      }
    } catch {
      // ignore transient network errors
    }
  }, [activeWorkspace]);

  React.useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  async function handleMarkAllRead() {
    if (!activeWorkspace) return;
    await fetch(`/api/backend/workspaces/${activeWorkspace.id}/notifications/read-all`, {
      method: 'POST',
    });
    await loadNotifications();
  }

  const breadcrumbs = React.useMemo(() => {
    const parts = pathname.split('/').filter(Boolean);
    return parts.map((part, idx) => ({
      label: part.charAt(0).toUpperCase() + part.slice(1),
      href: `/${parts.slice(0, idx + 1).join('/')}`,
    }));
  }, [pathname]);

  const filteredCommands = React.useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    const items = [
      ...NAV_ITEMS.map((n) => ({ label: `Go to ${n.label}`, action: () => router.push(n.href) })),
      { label: 'Create new workflow', action: () => setCreateWfOpen(true) },
      { label: 'Create new workspace', action: () => setCreateWsOpen(true) },
      { label: `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`, action: toggleTheme },
    ];
    if (!q) return items;
    return items.filter((item) => item.label.toLowerCase().includes(q));
  }, [cmdQuery, router, theme, toggleTheme]);

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/backend/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newWsName.trim() }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: { message?: string } };
        toast(err.error?.message ?? 'Failed to create workspace', 'error');
        return;
      }
      const body = (await res.json()) as { workspace: { id: string } };
      await refreshWorkspaces();
      setActiveWorkspaceId(body.workspace.id);
      setNewWsName('');
      setCreateWsOpen(false);
      toast('Workspace created', 'success');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWorkspace || !newWfName.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/backend/workspaces/${activeWorkspace.id}/workflows`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newWfName.trim(),
          description: newWfDesc.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const err = (await res.json()) as { error?: { message?: string } };
        toast(err.error?.message ?? 'Failed to create workflow', 'error');
        return;
      }
      const body = (await res.json()) as { workflow: { id: string } };
      setNewWfName('');
      setNewWfDesc('');
      setCreateWfOpen(false);
      toast('Draft workflow created', 'success');
      router.push(`/workflows/${body.workflow.id}/editor`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Mobile / Tablet backdrop */}
      {mobileOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[1px] lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        aria-label="Primary Navigation"
        className={`fixed inset-y-0 left-0 z-50 flex max-w-[85vw] flex-col border-r border-[var(--border)] bg-[var(--surface)] transition-transform duration-200 lg:static lg:z-auto lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-16 w-60' : 'w-60'
        } ${mobileOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full pointer-events-none lg:pointer-events-auto lg:translate-x-0'}`}
      >
        {/* Logo */}
        <div className="flex h-14 items-center justify-between border-b border-[var(--border)] px-3">
          <Link
            href="/dashboard"
            onClick={() => setMobileOpen(false)}
            className="flex min-w-0 items-center gap-2.5 overflow-hidden"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Workflow className="h-4 w-4" />
            </div>
            {(!sidebarCollapsed || mobileOpen) && (
              <span className="truncate text-sm font-semibold tracking-tight">FlowForge AI</span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
            className="inline-flex rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Toggle sidebar"
            className="hidden rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)] lg:inline-flex"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Workspace Switcher */}
        {(!sidebarCollapsed || mobileOpen) && (
          <div className="relative border-b border-[var(--border)] p-2.5">
            <button
              type="button"
              onClick={() => setWsMenuOpen((p) => !p)}
              className="flex w-full items-center justify-between rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-left text-xs hover:border-violet-500/40"
            >
              <span className="truncate font-medium">
                {activeWorkspace?.name ??
                  (loadingWorkspaces
                    ? 'Loading workspace…'
                    : workspaceError
                      ? 'Workspace error'
                      : 'No workspace')}
              </span>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            {wsMenuOpen && (
              <div className="absolute left-2.5 right-2.5 top-12 z-50 rounded-md border border-[var(--border)] bg-[var(--surface)] p-1 shadow-xl">
                {workspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      setActiveWorkspaceId(ws.id);
                      setWsMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs ${
                      ws.id === activeWorkspace?.id
                        ? 'bg-violet-500/15 text-violet-400'
                        : 'hover:bg-[var(--surface-elevated)]'
                    }`}
                  >
                    <span className="truncate">{ws.name}</span>
                    <span className="text-[10px] uppercase text-[var(--text-muted)]">{ws.role}</span>
                  </button>
                ))}
                <div className="my-1 border-t border-[var(--border)]" />
                <button
                  type="button"
                  onClick={() => {
                    setWsMenuOpen(false);
                    setCreateWsOpen(true);
                  }}
                  className="flex w-full items-center gap-1.5 rounded px-2 py-1.5 text-xs text-violet-400 hover:bg-[var(--surface-elevated)]"
                >
                  <Plus className="h-3.5 w-3.5" /> New workspace
                </button>
              </div>
            )}
          </div>
        )}

        {/* Navigation */}
        <nav className="flex-1 space-y-0.5 overflow-y-auto p-2">
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                title={sidebarCollapsed ? item.label : undefined}
                className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-violet-500/10 text-violet-400'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {(!sidebarCollapsed || mobileOpen) && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Bottom Sidebar */}
        <div className="space-y-1 border-t border-[var(--border)] p-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 shrink-0" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" />
            )}
            {(!sidebarCollapsed || mobileOpen) && (
              <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
            )}
          </button>

          <Link
            href="/guide"
            onClick={() => setMobileOpen(false)}
            className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] hover:text-[var(--text)]"
          >
            <HelpCircle className="h-4 w-4 shrink-0" />
            {(!sidebarCollapsed || mobileOpen) && <span>Help &amp; support</span>}
          </Link>

          {(!sidebarCollapsed || mobileOpen) && session?.user && (
            <div className="rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-2">
              <p className="truncate text-xs font-medium">{session.user.name ?? 'User'}</p>
              <p className="truncate text-[11px] text-[var(--text-muted)]">{session.user.email}</p>
            </div>
          )}

          <button
            type="button"
            onClick={() => signOut({ callbackUrl: '/login' })}
            aria-label="Log out"
            title="Log out"
            className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs text-rose-400 hover:bg-rose-500/10"
          >
            <LogOut className="h-4 w-4 shrink-0" />
            {(!sidebarCollapsed || mobileOpen) && <span>Log out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
        {/* Top Nav */}
        <header className="flex h-14 items-center justify-between gap-4 border-b border-[var(--border)] bg-[var(--surface)] px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              aria-expanded={mobileOpen}
              className="shrink-0 rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-elevated)] lg:hidden"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 truncate text-xs">
              {breadcrumbs.map((crumb, idx) => (
                <React.Fragment key={crumb.href}>
                  {idx > 0 && <span className="text-[var(--text-muted)]">/</span>}
                  <Link
                    href={crumb.href}
                    className={
                      idx === breadcrumbs.length - 1
                        ? 'font-medium text-[var(--text)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }
                  >
                    {crumb.label}
                  </Link>
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="hidden items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--text)] sm:inline-flex"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search or jump...</span>
              <kbd className="inline-flex items-center gap-0.5 rounded border border-[var(--border)] bg-[var(--surface)] px-1 text-[10px]">
                <Command className="h-2.5 w-2.5" />K
              </kbd>
            </button>

            <div className="relative">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Notifications"
                onClick={() => {
                  const next = !notifOpen;
                  setNotifOpen(next);
                  if (next) void loadNotifications();
                }}
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-rose-500" />
                )}
              </Button>
              {notifOpen && (
                <div className="absolute right-0 top-10 z-50 w-80 rounded-md border border-[var(--border)] bg-[var(--surface)] p-3 shadow-xl">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold">
                      Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
                    </p>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleMarkAllRead()}
                        className="text-[11px] text-violet-400 hover:underline"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p className="mt-2 text-xs text-[var(--text-muted)]">
                      No failure notifications yet.
                    </p>
                  ) : (
                    <div className="mt-2 max-h-64 space-y-2 overflow-y-auto">
                      {notifications.slice(0, 10).map((n) => (
                        <div
                          key={n.id}
                          className={`rounded border border-[var(--border)] p-2 text-xs ${
                            n.readAt ? 'opacity-70' : 'bg-[var(--surface-elevated)]'
                          }`}
                        >
                          <p className="font-medium text-rose-400">{n.title}</p>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                            {n.message}
                          </p>
                          {n.executionId && (
                            <Link
                              href={`/executions/${n.executionId}`}
                              onClick={() => setNotifOpen(false)}
                              className="mt-1 inline-block text-[10px] text-violet-400 hover:underline"
                            >
                              Inspect execution →
                            </Link>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <Button size="sm" onClick={() => setCreateWfOpen(true)}>
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Create workflow</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-label="Log out"
              title="Log out"
              onClick={() => signOut({ callbackUrl: '/login' })}
              className="text-rose-400 hover:bg-rose-500/10 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Log out</span>
            </Button>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>

      {/* Command Palette */}
      <Dialog
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        title="Command Palette"
        description="Navigate pages or trigger quick actions."
      >
        <div className="space-y-3">
          <Input
            autoFocus
            placeholder="Type a command or page..."
            value={cmdQuery}
            onChange={(e) => setCmdQuery(e.target.value)}
          />
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {filteredCommands.map((cmd) => (
              <button
                key={cmd.label}
                type="button"
                onClick={() => {
                  cmd.action();
                  setCmdOpen(false);
                  setCmdQuery('');
                }}
                className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-xs hover:bg-[var(--surface-elevated)]"
              >
                <span>{cmd.label}</span>
              </button>
            ))}
          </div>
        </div>
      </Dialog>

      {/* Create Workspace Dialog */}
      <Dialog
        open={createWsOpen}
        onClose={() => setCreateWsOpen(false)}
        title="Create Workspace"
        description="Workspaces isolate workflows, credentials, and team members."
      >
        <form onSubmit={handleCreateWorkspace} className="space-y-4">
          <Input
            label="Workspace Name"
            placeholder="e.g., Engineering Ops"
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateWsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create workspace'}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Create Workflow Dialog */}
      <Dialog
        open={createWfOpen}
        onClose={() => setCreateWfOpen(false)}
        title="Create Draft Workflow"
        description="Start a new workflow in the active workspace."
      >
        <form onSubmit={handleCreateWorkflow} className="space-y-4">
          <Input
            label="Workflow Name"
            placeholder="e.g., Daily Internship Finder"
            value={newWfName}
            onChange={(e) => setNewWfName(e.target.value)}
            required
          />
          <Input
            label="Description (optional)"
            placeholder="What does this automation do?"
            value={newWfDesc}
            onChange={(e) => setNewWfDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCreateWfOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !activeWorkspace}>
              {submitting ? 'Creating...' : 'Create draft'}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

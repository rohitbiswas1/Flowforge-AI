'use client';

import * as React from 'react';
import { useSession } from 'next-auth/react';
import { normalizeTimezone } from '@flowforge/shared';
import { fetchWithTimeout, readApiError } from '@/lib/fetch-with-timeout';

export type GuideLanguage = 'en' | 'hi' | 'bn';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  isPersonal: boolean;
  role: 'OWNER' | 'ADMIN' | 'EDITOR' | 'VIEWER';
}

export interface ToastItem {
  id: string;
  title: string;
  tone?: 'default' | 'success' | 'error';
}

interface AppContextValue {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  sidebarCollapsed: boolean;
  toggleSidebar: () => void;
  guideLang: GuideLanguage;
  setGuideLang: (lang: GuideLanguage) => void;
  breadcrumbLabels: Record<string, string>;
  setBreadcrumbLabel: (segment: string, label: string | null) => void;
  userTimezone: string;
  setUserTimezone: (tz: string) => void;
  workspaces: WorkspaceSummary[];
  activeWorkspace: WorkspaceSummary | null;
  setActiveWorkspaceId: (id: string) => void;
  refreshWorkspaces: () => Promise<void>;
  loadingWorkspaces: boolean;
  workspacesInitialized: boolean;
  workspaceError: string | null;
  toast: (title: string, tone?: ToastItem['tone']) => void;
}

const AppContext = React.createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { status } = useSession();
  const [theme, setTheme] = React.useState<'dark' | 'light'>('dark');
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false);
  const [guideLang, setGuideLangState] = React.useState<GuideLanguage>('en');
  const [breadcrumbLabels, setBreadcrumbLabels] = React.useState<Record<string, string>>({});
  const [userTimezone, setUserTimezoneState] = React.useState<string>('UTC');
  const [workspaces, setWorkspaces] = React.useState<WorkspaceSummary[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceIdState] = React.useState<string | null>(null);
  const [loadingWorkspaces, setLoadingWorkspaces] = React.useState(false);
  const [workspacesInitialized, setWorkspacesInitialized] = React.useState(false);
  const [workspaceError, setWorkspaceError] = React.useState<string | null>(null);
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);

  React.useEffect(() => {
    const savedTheme = localStorage.getItem('flowforge-theme');
    if (savedTheme === 'light' || savedTheme === 'dark') {
      setTheme(savedTheme);
      document.documentElement.classList.toggle('dark', savedTheme === 'dark');
    } else {
      document.documentElement.classList.add('dark');
    }

    const savedSidebar = localStorage.getItem('flowforge-sidebar-collapsed');
    if (savedSidebar === 'true') {
      setSidebarCollapsed(true);
    }

    const savedLang = localStorage.getItem('flowforge-guide-lang');
    if (savedLang === 'en' || savedLang === 'hi' || savedLang === 'bn') {
      setGuideLangState(savedLang);
    }

    const browserTz = normalizeTimezone(
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      'UTC',
    );
    setUserTimezoneState(browserTz);

    if (typeof window !== 'undefined' && !document.cookie.includes('ff_attrib=')) {
      try {
        const sp = new URLSearchParams(window.location.search);
        const utmSource = sp.get('utm_source')?.trim() || undefined;
        const utmMedium = sp.get('utm_medium')?.trim() || undefined;
        const utmCampaign = sp.get('utm_campaign')?.trim() || undefined;
        let referrerDomain: string | undefined;
        if (document.referrer) {
          try {
            const refUrl = new URL(document.referrer);
            if (refUrl.hostname && refUrl.hostname !== window.location.hostname) {
              referrerDomain = refUrl.hostname.slice(0, 120);
            }
          } catch {
            // ignore invalid referrer
          }
        }
        const source = utmSource || referrerDomain || 'direct';
        const attrib = {
          source,
          ...(referrerDomain ? { referrer: referrerDomain } : {}),
          ...(utmSource ? { utmSource } : {}),
          ...(utmMedium ? { utmMedium } : {}),
          ...(utmCampaign ? { utmCampaign } : {}),
        };
        document.cookie = `ff_attrib=${encodeURIComponent(JSON.stringify(attrib))}; path=/; max-age=${7 * 86400}; samesite=lax`;
      } catch {
        // ignore cookie errors
      }
    }
  }, []);

  const setUserTimezone = React.useCallback((tz: string) => {
    setUserTimezoneState(normalizeTimezone(tz, 'UTC'));
  }, []);

  const setGuideLang = React.useCallback((lang: GuideLanguage) => {
    setGuideLangState(lang);
    localStorage.setItem('flowforge-guide-lang', lang);
  }, []);

  const setBreadcrumbLabel = React.useCallback((segment: string, label: string | null) => {
    setBreadcrumbLabels((prev) => {
      if (label === null) {
        if (!(segment in prev)) return prev;
        const copy = { ...prev };
        delete copy[segment];
        return copy;
      }
      if (prev[segment] === label) return prev;
      return { ...prev, [segment]: label };
    });
  }, []);

  const toast = React.useCallback((title: string, tone: ToastItem['tone'] = 'default') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, { id, title, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  const toggleTheme = React.useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('flowforge-theme', next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      return next;
    });
  }, []);

  const toggleSidebar = React.useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      localStorage.setItem('flowforge-sidebar-collapsed', String(next));
      return next;
    });
  }, []);

  const setActiveWorkspaceId = React.useCallback((id: string) => {
    setActiveWorkspaceIdState(id);
    localStorage.setItem('flowforge-workspace-id', id);
  }, []);

  const refreshWorkspaces = React.useCallback(async () => {
    if (status !== 'authenticated') return;
    setLoadingWorkspaces(true);
    setWorkspaceError(null);
    try {
      const res = await fetchWithTimeout('/api/backend/workspaces', { cache: 'no-store' }, 60000, { retries: 1, retryDelayMs: 2000 });
      if (!res.ok) {
        const msg = await readApiError(res, 'Could not load your workspace. Please retry.');
        setWorkspaceError(msg);
        return;
      }
      const data = (await res.json()) as { workspaces: WorkspaceSummary[] };
      setWorkspaces(data.workspaces);

      const savedId = localStorage.getItem('flowforge-workspace-id');
      const matched = data.workspaces.find((w) => w.id === savedId);
      const fallback = data.workspaces[0] ?? null;
      if (matched) {
        setActiveWorkspaceIdState(matched.id);
      } else if (fallback) {
        setActiveWorkspaceIdState(fallback.id);
        localStorage.setItem('flowforge-workspace-id', fallback.id);
      }
    } catch (err) {
      setWorkspaceError(
        (err as Error)?.message || 'Unable to load workspace. Check your connection and retry.',
      );
    } finally {
      setLoadingWorkspaces(false);
      setWorkspacesInitialized(true);
    }
  }, [status]);

  React.useEffect(() => {
    if (status === 'authenticated') {
      void refreshWorkspaces();
      const tz =
        typeof Intl !== 'undefined'
          ? normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', 'UTC')
          : 'UTC';
      fetch('/api/backend/auth/me', {
        cache: 'no-store',
        headers: { 'x-client-tz': tz },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { user?: { timezone?: string } } | null) => {
          if (d?.user?.timezone && d.user.timezone !== 'UTC') {
            setUserTimezoneState(normalizeTimezone(d.user.timezone, 'UTC'));
          }
        })
        .catch(() => {});
    } else if (status === 'unauthenticated') {
      setWorkspaces([]);
      setActiveWorkspaceIdState(null);
      setWorkspaceError(null);
      setWorkspacesInitialized(false);
    }
  }, [status, refreshWorkspaces]);

  const activeWorkspace = React.useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? workspaces[0] ?? null,
    [workspaces, activeWorkspaceId],
  );

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        sidebarCollapsed,
        toggleSidebar,
        guideLang,
        setGuideLang,
        breadcrumbLabels,
        setBreadcrumbLabel,
        userTimezone,
        setUserTimezone,
        workspaces,
        activeWorkspace,
        setActiveWorkspaceId,
        refreshWorkspaces,
        loadingWorkspaces,
        workspacesInitialized,
        workspaceError,
        toast,
      }}
    >
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-md border px-3.5 py-2.5 text-xs font-medium shadow-lg ${
              t.tone === 'error'
                ? 'border-rose-500/40 bg-rose-950/90 text-rose-100'
                : t.tone === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100'
                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
            }`}
          >
            {t.title}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = React.useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

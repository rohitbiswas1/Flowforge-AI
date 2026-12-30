import type { Metadata } from 'next';
import Link from 'next/link';
import { Workflow } from 'lucide-react';
import { auth } from '@/auth';
import { AppShell } from '@/components/layout/app-shell';
import { GuideContent } from '@/components/guide/guide-content';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'How to Use',
};

export default async function GuidePage() {
  const session = await auth();
  const isSignedIn = Boolean(session?.user?.id);

  if (isSignedIn) {
    return (
      <AppShell>
        <GuideContent isSignedIn />
      </AppShell>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)]/80 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Workflow className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">FlowForge AI</span>
          </Link>
          <nav className="flex items-center gap-4 text-xs font-medium text-[var(--text-muted)]">
            <Link href="/#templates" className="hover:text-[var(--text)]">
              Templates
            </Link>
            <Link href="/login" className="hover:text-[var(--text)]">
              Log in
            </Link>
            <Link
              href="/register"
              className="inline-flex h-8 items-center rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
            >
              Create account
            </Link>
          </nav>
        </div>
      </header>
      <main className="px-4 py-8 lg:px-6">
        <GuideContent isSignedIn={false} />
      </main>
    </div>
  );
}

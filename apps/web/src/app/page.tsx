import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  Lock,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import { APP_INFO, OFFICIAL_TEMPLATE_SPECS } from '@flowforge/shared';
import { auth } from '@/auth';
import { ApiWarmup } from '@/components/layout/api-warmup';

export const dynamic = 'force-dynamic';

const PREVIEW_STEPS = [
  { label: 'Schedule Trigger', detail: 'Every morning at 08:00 (your timezone)', category: 'Trigger' },
  { label: 'Fetch GitHub Issues', detail: 'Pull open issues with title, state & link', category: 'Action' },
  { label: 'Filter & Summarize', detail: 'Keep matching items or summarize with Gemini', category: 'Logic' },
  { label: 'Append Google Sheet', detail: 'Auto-formatted headers, wrapped rows & dedupe', category: 'Output' },
];

export default async function LandingPage() {
  const session = await auth();
  const isSignedIn = Boolean(session?.user?.id);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <ApiWarmup />
      {/* Header */}
      <header className="border-b border-[var(--border)] bg-[var(--surface)]/80 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Workflow className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold tracking-tight">{APP_INFO.name}</span>
          </Link>

          <nav className="flex items-center gap-5 text-xs font-medium text-[var(--text-muted)]">
            <Link href="/#templates" className="hidden hover:text-[var(--text)] sm:inline">
              Templates
            </Link>
            <Link href="/guide" className="hover:text-[var(--text)]">
              How to Use
            </Link>
            {isSignedIn ? (
              <Link
                href="/dashboard"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
              >
                <LayoutDashboard className="h-3.5 w-3.5" /> Dashboard
              </Link>
            ) : (
              <>
                <Link href="/login" className="hover:text-[var(--text)]">
                  Log in
                </Link>
                <Link
                  href="/register"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
                >
                  Create account <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6">
        {/* Hero */}
        <section className="py-16 lg:py-24">
          <div className="grid items-center gap-12 lg:grid-cols-2">
            <div className="space-y-6">
              <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--text-muted)]">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span>Visual Automations • Built-in AI • Private Credentials</span>
              </div>
              <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
                {APP_INFO.tagline}
              </h1>
              <p className="max-w-lg text-base leading-relaxed text-[var(--text-muted)]">
                Describe what you want in plain English, Hindi, or Bengali. FlowForge AI builds the
                workflow, checks every connection automatically, and runs it safely on your
                schedule.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {isSignedIn ? (
                  <Link
                    href="/dashboard"
                    className="inline-flex h-10 items-center gap-2 rounded-md bg-violet-600 px-5 text-sm font-medium text-white hover:bg-violet-500"
                  >
                    <LayoutDashboard className="h-4 w-4" /> Go to Dashboard
                  </Link>
                ) : (
                  <>
                    <Link
                      href="/register"
                      className="inline-flex h-10 items-center gap-2 rounded-md bg-violet-600 px-5 text-sm font-medium text-white hover:bg-violet-500"
                    >
                      Create account <ArrowRight className="h-4 w-4" />
                    </Link>
                    <Link
                      href="/login"
                      className="inline-flex h-10 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-5 text-sm font-medium hover:bg-[var(--surface-elevated)]"
                    >
                      Log in
                    </Link>
                  </>
                )}
                <Link
                  href="/guide"
                  className="inline-flex h-10 items-center gap-1.5 px-3 text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <BookOpen className="h-4 w-4" /> How to Use
                </Link>
              </div>
            </div>

            {/* Live Workflow Preview */}
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2">
                  <Workflow className="h-4 w-4 text-violet-400" />
                  <span className="text-xs font-medium">Example Workflow</span>
                </div>
                <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-400">
                  Ready to Run
                </span>
              </div>
              <div className="space-y-3">
                {PREVIEW_STEPS.map((node, index) => (
                  <div key={node.label} className="space-y-3">
                    <div className="flex items-center justify-between rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-3.5 py-2.5">
                      <div>
                        <p className="text-xs font-medium">{node.label}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">{node.detail}</p>
                      </div>
                      <span className="rounded bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-400">
                        {node.category}
                      </span>
                    </div>
                    {index < PREVIEW_STEPS.length - 1 && (
                      <div className="ml-5 h-3 w-px bg-[var(--border)]" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-4 text-[11px] text-[var(--text-muted)]">
                Edit any step in the visual workflow editor, dry-run with Simulate, and let
                Workflow Doctor fix setup mistakes automatically.
              </p>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="border-t border-[var(--border)] py-14">
          <div className="mb-8 max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight">Built for reliability and control</h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Create automations without coding, test them before running, and keep full control
              over your connected accounts.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <Cpu className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Automatic Self-Healing</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                FlowForge validates field mappings, repairs common configuration mistakes, and
                retries temporary network hiccups automatically.
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <GitBranch className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Version History &amp; Undo</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Every workflow update keeps safe history snapshots so you can compare changes or
                restore an earlier version anytime.
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <KeyRound className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Private Encrypted Vault</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Your Google, GitHub, and API tokens are encrypted on the server, masked in the UI,
                and never shared between users.
              </p>
            </div>
          </div>
        </section>

        {/* Starter Templates (#templates) */}
        <section id="templates" className="scroll-mt-20 border-t border-[var(--border)] py-14">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">Ready-to-use templates</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Pick any starter blueprint to create a working draft workflow in one click.
              </p>
            </div>
            <Link
              href="/templates"
              className="inline-flex items-center gap-1 text-xs font-medium text-violet-400 hover:underline"
            >
              Browse all templates <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {OFFICIAL_TEMPLATE_SPECS.map((tpl) => (
              <Link
                key={tpl.slug}
                href={`/templates?highlight=${encodeURIComponent(tpl.slug)}`}
                className="group flex flex-col justify-between rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5 transition-colors hover:border-violet-500/50"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium group-hover:text-violet-400">{tpl.title}</h3>
                    <span className="rounded bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]">
                      {tpl.category}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
                    {tpl.description}
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-violet-400">
                  Use template <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* Privacy-first & Open-Source */}
        <section className="grid gap-6 border-t border-[var(--border)] py-14 lg:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-3 flex items-center gap-2 text-violet-400">
              <ShieldCheck className="h-5 w-5" />
              <h2 className="text-base font-semibold text-[var(--text)]">
                Your Accounts Stay Yours
              </h2>
            </div>
            <ul className="space-y-2 text-xs text-[var(--text-muted)]">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Every user works inside their own private workspace with role permissions
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Tokens and secrets are encrypted with AES-256-GCM and redacted from logs
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Optional Privacy Mode keeps sensitive workflows from calling external AI
              </li>
            </ul>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-3 flex items-center gap-2 text-violet-400">
              <Lock className="h-5 w-5" />
              <h2 className="text-base font-semibold text-[var(--text)]">
                100% Open Source (MIT)
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              FlowForge AI is open-source under the MIT License. Use the hosted workspace or
              self-host on your own infrastructure with full transparency.
            </p>
            <div className="mt-4">
              <Link
                href="/guide"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 hover:underline"
              >
                Read the step-by-step How to Use guide <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-[var(--text-muted)]">
          <span>{`${APP_INFO.name} — ${APP_INFO.tagline}`}</span>
          <div className="flex items-center gap-4">
            <Link href="/guide" className="hover:text-[var(--text)]">
              How to Use
            </Link>
            <Link href="/privacy" className="hover:text-[var(--text)]">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-[var(--text)]">
              Terms
            </Link>
            {isSignedIn ? (
              <Link href="/dashboard" className="hover:text-[var(--text)]">
                Dashboard
              </Link>
            ) : (
              <>
                <Link href="/login" className="hover:text-[var(--text)]">
                  Log in
                </Link>
                <Link href="/register" className="hover:text-[var(--text)]">
                  Create account
                </Link>
              </>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}

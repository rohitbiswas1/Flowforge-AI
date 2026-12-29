import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cpu,
  GitBranch,
  KeyRound,
  Lock,
  ShieldCheck,
  Sparkles,
  Terminal,
  Workflow,
} from 'lucide-react';
import { APP_INFO } from '@flowforge/shared';

const DEMO_NODES = [
  { label: 'Schedule Trigger', detail: 'Daily 08:00 UTC', category: 'Trigger' },
  { label: 'HTTP Request', detail: 'GET /internships (SSRF-guarded)', category: 'Action' },
  { label: 'Filter Condition', detail: 'compensation == "paid"', category: 'Logic' },
  { label: 'Save Result', detail: 'Store in workspace history', category: 'Output' },
];

const EXAMPLES = [
  {
    title: 'Daily Internship Finder',
    description: 'Poll authorized job APIs each morning, filter for paid roles, and archive matches.',
  },
  {
    title: 'Website Availability Monitor',
    description: 'Check critical HTTP endpoints on a schedule and route non-200 responses to alerts.',
  },
  {
    title: 'Email & Issue Triage',
    description: 'Classify inbound messages or GitHub issues and forward structured summaries.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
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
            <Link href="/docs" className="hover:text-[var(--text)]">
              Documentation
            </Link>
            <Link href="/login" className="hover:text-[var(--text)]">
              Log in
            </Link>
            <Link
              href="/register"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-violet-600 px-3 text-xs font-medium text-white hover:bg-violet-500"
            >
              Get Started <ArrowRight className="h-3.5 w-3.5" />
            </Link>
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
                <span>Open-Source • MIT License • Self-Hostable</span>
              </div>
              <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
                {APP_INFO.tagline}
              </h1>
              <p className="max-w-lg text-base leading-relaxed text-[var(--text-muted)]">
                FlowForge AI is an intelligent automation platform with an original DAG execution
                engine, schema-validated AI workflow generation, and strict workspace-level
                security.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href="/register"
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-violet-600 px-5 text-sm font-medium text-white hover:bg-violet-500"
                >
                  Get Started <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex h-10 items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-5 text-sm font-medium hover:bg-[var(--surface-elevated)]"
                >
                  Log in
                </Link>
                <Link
                  href="/docs"
                  className="inline-flex h-10 items-center gap-1.5 px-3 text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <BookOpen className="h-4 w-4" /> Docs
                </Link>
              </div>
            </div>

            {/* Clearly labeled workflow demonstration */}
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="mb-4 flex items-center justify-between border-b border-[var(--border)] pb-3">
                <div className="flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-violet-400" />
                  <span className="text-xs font-medium">Workflow Graph Preview</span>
                </div>
                <span className="rounded border border-[var(--border)] bg-[var(--surface-elevated)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                  Demonstration
                </span>
              </div>
              <div className="space-y-3">
                {DEMO_NODES.map((node, index) => (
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
                    {index < DEMO_NODES.length - 1 && (
                      <div className="ml-5 h-3 w-px bg-[var(--border)]" aria-hidden="true" />
                    )}
                  </div>
                ))}
              </div>
              <p className="mt-4 text-[11px] text-[var(--text-muted)]">
                Illustrative workflow demonstration. Visual canvas and live execution engine arrive
                in Phases 3 and 4.
              </p>
            </div>
          </div>
        </section>

        {/* Product Explanation & Features */}
        <section className="border-t border-[var(--border)] py-14">
          <div className="mb-8 max-w-2xl">
            <h2 className="text-2xl font-semibold tracking-tight">Built for reliability and control</h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Designed from first principles to avoid per-task pricing cliffs, opaque black-box
              debugging, and unvalidated AI execution.
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <Cpu className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Deterministic DAG Engine</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Topological execution, cycle detection, conditional branching, per-node timeouts,
                and exponential backoff retries.
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <GitBranch className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Immutable Versioning</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Every workflow edit is tracked in immutable version snapshots with clear audit
                history.
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
              <KeyRound className="mb-3 h-5 w-5 text-violet-400" />
              <h3 className="text-sm font-medium">Encrypted Credentials</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Secrets are encrypted at rest with AES-256-GCM, masked in UI responses, and
                isolated per workspace.
              </p>
            </div>
          </div>
        </section>

        {/* Real-world Examples */}
        <section className="border-t border-[var(--border)] py-14">
          <h2 className="mb-6 text-xl font-semibold tracking-tight">Real-world automation examples</h2>
          <div className="grid gap-4 sm:grid-cols-3">
            {EXAMPLES.map((ex) => (
              <div
                key={ex.title}
                className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5"
              >
                <h3 className="text-sm font-medium">{ex.title}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                  {ex.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Privacy-first & Open-Source */}
        <section className="grid gap-6 border-t border-[var(--border)] py-14 lg:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="mb-3 flex items-center gap-2 text-violet-400">
              <ShieldCheck className="h-5 w-5" />
              <h2 className="text-base font-semibold text-[var(--text)]">
                Privacy-First Architecture
              </h2>
            </div>
            <ul className="space-y-2 text-xs text-[var(--text-muted)]">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Workspace-level data isolation with role-based access control (Owner, Admin, Editor, Viewer)
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                SSRF protection on outbound HTTP requests and secret redaction in logs
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                Privacy Mode flag to keep sensitive workflows local without external AI calls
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
              FlowForge AI is licensed under the permissive MIT License. Self-host on your own
              infrastructure with PostgreSQL and Redis, inspect every line of the execution engine,
              and build custom nodes without proprietary lock-in.
            </p>
            <div className="mt-4">
              <Link
                href="/docs"
                className="text-xs font-medium text-violet-400 hover:underline"
              >
                Read the architecture &amp; documentation →
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)] py-8">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-[var(--text-muted)]">
          <span>
            {APP_INFO.name} — {APP_INFO.tagline}
          </span>
          <div className="flex items-center gap-4">
            <Link href="/docs" className="hover:text-[var(--text)]">
              Documentation
            </Link>
            <Link href="/privacy" className="hover:text-[var(--text)]">
              Privacy
            </Link>
            <Link href="/terms" className="hover:text-[var(--text)]">
              Terms
            </Link>
            <Link href="/login" className="hover:text-[var(--text)]">
              Log in
            </Link>
            <Link href="/register" className="hover:text-[var(--text)]">
              Register
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

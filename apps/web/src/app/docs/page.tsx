import Link from 'next/link';
import { ArrowLeft, BookOpen, KeyRound, ShieldCheck, Workflow } from 'lucide-react';

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto max-w-4xl space-y-8 px-6 py-12">
        <div className="flex items-center justify-between border-b border-[var(--border)] pb-6">
          <div className="flex items-center gap-3">
            <BookOpen className="h-5 w-5 text-violet-400" />
            <div>
              <h1 className="text-xl font-semibold tracking-tight">FlowForge AI Documentation</h1>
              <p className="text-xs text-[var(--text-muted)]">
                Architecture, security model, and developer guide.
              </p>
            </div>
          </div>
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs hover:bg-[var(--surface-elevated)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to app
          </Link>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <Workflow className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">Workflows &amp; Versioning</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Every workflow belongs to a workspace and stores immutable version snapshots
              (`WorkflowVersion`) with canonical JSON graphs and normalized node/connection tables.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <ShieldCheck className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">Workspace Isolation &amp; RBAC</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Every API endpoint verifies Auth.js session identity and checks `WorkspaceMember`
              roles (`OWNER`, `ADMIN`, `EDITOR`, `VIEWER`) before reading or mutating resources.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <KeyRound className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">Encrypted Credentials</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Credentials are encrypted server-side using AES-256-GCM with unique random IVs and
              authentication tags. Plaintext secrets are never returned by any API endpoint.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <BookOpen className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">Repository Docs</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Full technical documentation is maintained in `docs/ARCHITECTURE.md`, `docs/API.md`,
              and `docs/RESEARCH.md` in the repository.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

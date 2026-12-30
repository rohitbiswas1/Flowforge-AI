import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  HelpCircle,
  KeyRound,
  Play,
  Sparkles,
  Stethoscope,
} from 'lucide-react';

export const metadata: Metadata = {
  title: 'Help & Guide',
};

export default function DocsPage() {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto max-w-4xl space-y-8 px-6 py-12">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border)] pb-6">
          <div className="flex items-center gap-3">
            <BookOpen className="h-5 w-5 text-violet-400" />
            <div>
              <h1 className="text-xl font-semibold tracking-tight">FlowForge AI Help Guide</h1>
              <p className="text-xs text-[var(--text-muted)]">
                Everything you need to build, connect, and run your automations step by step.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/guide"
              className="inline-flex items-center gap-1.5 rounded-md bg-violet-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-violet-500"
            >
              <HelpCircle className="h-3.5 w-3.5" /> Interactive Guide (EN / हिन्दी / বাংলা)
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs hover:bg-[var(--surface-elevated)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Dashboard
            </Link>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <Sparkles className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">1. Create Workflows with AI</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Click <strong>Generate with AI</strong> from Overview or Workflows and describe what
              you want in plain English, Hindi, or Bengali. FlowForge generates the steps and opens
              them in the visual editor.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <KeyRound className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">2. Connect Your Accounts</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Open <strong>Credentials</strong> to connect Google Sheets, Gmail, GitHub, Telegram,
              or your own Gemini API key. Every credential is encrypted and private to your
              workspace.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <Play className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">3. Simulate, Run &amp; Schedule</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              Use <strong>Simulate</strong> to preview data safely without sending emails or editing
              sheets. Click <strong>Run Workflow</strong> to execute live, or{' '}
              <strong>Activate</strong> to run automatically in your timezone.
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-5">
            <Stethoscope className="mb-2 h-4 w-4 text-violet-400" />
            <h2 className="text-sm font-medium">4. Automatic Self-Healing Doctor</h2>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
              FlowForge checks for missing fields, invalid sheet ranges, and mismatched inputs
              automatically. If an account permission expires, Doctor tells you exactly which account
              to reconnect.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

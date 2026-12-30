import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export const metadata = {
  title: 'Terms of Service',
};

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-12">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-violet-400 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to FlowForge AI
          </Link>
          <Link href="/privacy" className="text-xs text-[var(--text-muted)] hover:underline">
            Privacy Policy
          </Link>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight">Terms of Service</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Effective Date: December 29, 2026
        </p>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">1. Acceptance of Terms</h2>
          <p>
            By accessing or using FlowForge AI, you agree to be bound by these Terms of Service and
            our Privacy Policy.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">
            2. User Accounts &amp; Credentials
          </h2>
          <p>
            You are responsible for maintaining the security of your account and the external
            credentials (such as Google OAuth connections, GitHub tokens, and Gemini API keys) you
            connect to your workspace. You must only automate services and data sources you are
            authorized to access.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">3. Acceptable Use</h2>
          <p>
            You may not use FlowForge AI to send spam, bypass external service rate limits or
            authentication controls, probe private network infrastructure, or violate applicable
            laws or third-party provider terms.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">4. Software License &amp; Liability</h2>
          <p>
            FlowForge AI is provided under the MIT License on an &ldquo;as is&rdquo; basis without
            warranties of any kind. You are responsible for reviewing AI-generated workflows and
            confirming outbound actions before running them on production data.
          </p>
        </section>
      </main>
    </div>
  );
}

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';

export const metadata = {
  title: 'Privacy Policy',
};

export default function PrivacyPage() {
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
          <Link href="/terms" className="text-xs text-[var(--text-muted)] hover:underline">
            Terms of Service
          </Link>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Effective Date: December 29, 2026
        </p>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">1. Information We Collect</h2>
          <p>
            FlowForge AI collects the account details you provide when registering (name, email
            address, and hashed password), workflow definitions you create, and execution logs
            generated when your workflows run.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">
            2. User-Owned Credentials &amp; Google API Data
          </h2>
          <p>
            Every user connects their own third-party accounts (such as Google Sheets, Gmail,
            GitHub, or Gemini API keys) inside their isolated workspace. All OAuth tokens and API
            keys are encrypted at rest with AES-256-GCM, are never shared across users or
            workspaces, and are automatically redacted from logs and API responses.
          </p>
          <p>
            FlowForge AI&apos;s use and transfer of information received from Google APIs adheres to
            the Google API Services User Data Policy, including the Limited Use requirements. We
            only access Google Sheets or Gmail data to execute the workflows you explicitly
            configure and run, and we never use Google user data to train AI models or share it
            with advertisers.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">3. Data Isolation &amp; Deletion</h2>
          <p>
            Workspaces enforce strict role-based access control (RBAC). You may disconnect or
            delete any stored credential at any time from the Credentials page, which immediately
            revokes OAuth access where supported and removes the encrypted secret from the database.
          </p>
        </section>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">4. Security Controls</h2>
          <p>
            We protect user data using HTTPS/TLS in transit, AES-256-GCM envelope encryption at
            rest, PKCE + single-use OAuth state validation, SSRF outbound request filtering, and
            rate-limited API endpoints.
          </p>
        </section>
      </main>
    </div>
  );
}

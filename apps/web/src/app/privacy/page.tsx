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
          Effective Date: January 1, 2027
        </p>

        <section className="space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
          <h2 className="text-base font-medium text-[var(--text)]">1. Information We Collect</h2>
          <p>
            FlowForge AI collects the account details you provide when registering or signing in
            (name, email address, OAuth provider identity, profile photo URL, timezone, and hashed
            password when using email login), workflow metadata and execution logs generated when
            your workflows run, and optional signup attribution parameters (referrer domain or UTM
            campaign tags).
          </p>
          <p>
            To protect accounts and operate the platform reliably, we also record operational
            activity metadata during sign-in and active sessions: login timestamps, session
            activity timestamps (throttled to at most once every 15 minutes), device type,
            operating system, browser name, preferred language, approximate city/country derived
            from edge network headers, and a truncated network prefix (/24 IPv4 or /48 IPv6) plus
            irreversible HMAC-SHA256 hash. We do not store full raw IP addresses long-term, and
            administrators can never view your passwords, password hashes, OAuth tokens, API keys,
            credential values, or workflow configuration secrets.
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
          <h2 className="text-base font-medium text-[var(--text)]">
            3. Data Isolation, Retention &amp; Deletion
          </h2>
          <p>
            Workspaces enforce strict role-based access control (RBAC). Device and session
            activity telemetry events are automatically purged after 90 days. Audit logs and
            execution history are retained for operational security and troubleshooting until you
            delete your workflow or account. You may disconnect or delete any stored credential at
            any time from the Credentials page, or delete your account from Settings, which removes
            associated personal data from the database.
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

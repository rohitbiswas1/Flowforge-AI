'use client';

import * as React from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Mail, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export default function ForgotPasswordPage() {
  const [email, setEmail] = React.useState('');
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<{
    message: string;
    devResetUrl?: string;
    emailConfigured?: boolean;
  } | null>(null);

  React.useEffect(() => {
    document.title = 'Forgot Password — FlowForge AI';
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const body = (await res.json()) as {
        message?: string;
        devResetUrl?: string;
        emailConfigured?: boolean;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(body.error?.message ?? 'Could not process password reset request.');
        return;
      }
      setResult({
        message: body.message ?? 'Check your inbox for a password reset link.',
        devResetUrl: body.devResetUrl,
        emailConfigured: body.emailConfigured,
      });
    } catch {
      setError('Unable to reach the server. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4">
      <div className="w-full max-w-sm space-y-6 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="space-y-2 text-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Workflow className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold">FlowForge AI</span>
          </Link>
          <h1 className="text-lg font-semibold tracking-tight">Reset your password</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Enter your account email and we&apos;ll send you a reset link.
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {error}
          </div>
        )}

        {result ? (
          <div className="space-y-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{result.message}</p>
            </div>
            {result.devResetUrl && (
              <div className="rounded border border-[var(--border)] bg-[var(--surface)] p-2 text-[11px] text-[var(--text)]">
                <p className="mb-1 text-[var(--text-muted)]">Development Reset Link:</p>
                <Link href={result.devResetUrl} className="break-all text-violet-400 underline">
                  Open reset link
                </Link>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" disabled={loading}>
              <Mail className="h-3.5 w-3.5" />
              {loading ? 'Sending reset link...' : 'Send reset link'}
            </Button>
          </form>
        )}

        <div className="text-center">
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-violet-400 hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to login
          </Link>
        </div>
      </div>
    </div>
  );
}

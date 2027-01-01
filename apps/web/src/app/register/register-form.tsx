'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { CheckCircle2, Circle, Eye, EyeOff, Info, Workflow } from 'lucide-react';
import { ApiWarmup } from '@/components/layout/api-warmup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface OAuthProvidersState {
  google: boolean;
  github: boolean;
}

function getPasswordStrength(password: string): { score: number; label: string } {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password)) score++;
  if (/[a-z]/.test(password)) score++;
  if (/[0-9]/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;

  if (score <= 2) return { score, label: 'Weak' };
  if (score <= 3) return { score, label: 'Fair' };
  return { score, label: 'Strong' };
}

export function RegisterForm({ initialOAuth }: { initialOAuth: OAuthProvidersState }) {
  const router = useRouter();
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<{
    name?: string;
    email?: string;
    password?: string;
  }>({});
  const [loading, setLoading] = React.useState(false);
  const [oauth, setOauth] = React.useState<OAuthProvidersState>(initialOAuth);

  React.useEffect(() => {
    let active = true;
    fetch('/api/auth/providers-status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { providers?: OAuthProvidersState } | null) => {
        if (active && d?.providers) setOauth(d.providers);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const strength = getPasswordStrength(password);
  const rules = [
    { label: 'At least 8 characters', met: password.length >= 8 },
    { label: 'One uppercase letter (A-Z)', met: /[A-Z]/.test(password) },
    { label: 'One lowercase letter (a-z)', met: /[a-z]/.test(password) },
    { label: 'One number (0-9)', met: /[0-9]/.test(password) },
  ];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const nextFieldErrors: { name?: string; email?: string; password?: string } = {};
    if (name.trim().length < 2) {
      nextFieldErrors.name = 'Full name must be at least 2 characters.';
    }
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextFieldErrors.email = 'Please enter a valid email address.';
    }
    if (!rules.every((r) => r.met)) {
      nextFieldErrors.password = 'Password must meet all requirements listed below.';
    }
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;

    setLoading(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      let attribution: Record<string, string> | undefined;
      if (typeof window !== 'undefined') {
        const sp = new URLSearchParams(window.location.search);
        const utmSource = sp.get('utm_source')?.trim();
        const utmMedium = sp.get('utm_medium')?.trim();
        const utmCampaign = sp.get('utm_campaign')?.trim();
        let refHost = '';
        if (document.referrer) {
          try {
            const u = new URL(document.referrer);
            if (u.hostname !== window.location.hostname) refHost = u.hostname;
          } catch {
            // ignore
          }
        }
        const cookieMatch = document.cookie.match(/(?:^|;\s*)ff_attrib=([^;]+)/);
        let cookieAttrib: Record<string, string> = {};
        if (cookieMatch?.[1]) {
          try {
            cookieAttrib = JSON.parse(decodeURIComponent(cookieMatch[1])) as Record<string, string>;
          } catch {
            // ignore
          }
        }
        attribution = {
          ...cookieAttrib,
          ...(utmSource ? { utmSource, source: utmSource } : {}),
          ...(utmMedium ? { utmMedium } : {}),
          ...(utmCampaign ? { utmCampaign } : {}),
          ...(refHost ? { referrer: refHost, source: utmSource || refHost } : {}),
        };
        if (!attribution.source) attribution.source = 'direct';
      }
      const regRes = await fetch('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: trimmedEmail,
          password,
          timezone,
          ...(attribution ? { attribution } : {}),
        }),
      });

      if (!regRes.ok) {
        let message = 'Registration failed. Please check your details.';
        try {
          const body = (await regRes.json()) as { error?: { message?: string } };
          if (body.error?.message) message = body.error.message;
        } catch {
          // non-JSON response
        }
        setError(message);
        return;
      }

      try {
        const loginRes = await signIn('credentials', {
          email: trimmedEmail,
          password,
          redirect: false,
        });

        if (loginRes?.error) {
          router.push('/login');
          return;
        }
      } catch {
        router.push('/login');
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Unable to reach the registration service. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] px-4 py-8">
      <ApiWarmup />
      <div className="w-full max-w-sm space-y-5 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="space-y-2 text-center">
          <Link href="/" className="inline-flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-400">
              <Workflow className="h-4 w-4" />
            </div>
            <span className="text-sm font-semibold">FlowForge AI</span>
          </Link>
          <h1 className="text-lg font-semibold tracking-tight">Create your account</h1>
          <p className="text-xs text-[var(--text-muted)]">
            A private workspace will be created automatically.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <Input
            label="Full Name"
            name="name"
            placeholder="Alex Rivera"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.name)}
            error={fieldErrors.name}
          />

          <Input
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
            }}
            aria-invalid={Boolean(fieldErrors.email)}
            error={fieldErrors.email}
          />

          <div className="space-y-2">
            <label htmlFor="password" className="block text-xs font-medium text-[var(--text-muted)]">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Create a strong password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                }}
                aria-invalid={Boolean(fieldErrors.password)}
                className={`h-9 w-full rounded-md border bg-[var(--surface)] px-3 pr-9 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-1 ${
                  fieldErrors.password
                    ? 'border-rose-500 focus:border-rose-500 focus:ring-rose-500'
                    : 'border-[var(--border)] focus:border-violet-500 focus:ring-violet-500'
                }`}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {fieldErrors.password && (
              <p role="alert" className="text-[11px] text-rose-400">
                {fieldErrors.password}
              </p>
            )}
            {password.length > 0 && (
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--text-muted)]">{`Strength: ${strength.label}`}</span>
                <div className="flex gap-1">
                  {[1, 2, 3, 4].map((bar) => (
                    <span
                      key={bar}
                      className={`h-1 w-5 rounded-full ${
                        strength.score >= bar
                          ? strength.score >= 4
                            ? 'bg-emerald-500'
                            : strength.score >= 3
                              ? 'bg-amber-500'
                              : 'bg-rose-500'
                          : 'bg-[var(--surface-elevated)]'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Persistent password rules */}
            <ul className="grid grid-cols-1 gap-1 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-2.5 text-[11px]">
              {rules.map((rule) => (
                <li
                  key={rule.label}
                  className={`flex items-center gap-1.5 ${
                    rule.met ? 'text-emerald-400' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {rule.met ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : (
                    <Circle className="h-3 w-3 shrink-0" />
                  )}
                  <span>{rule.label}</span>
                </li>
              ))}
            </ul>
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Creating account...' : 'Create account'}
          </Button>
        </form>

        <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
          <p className="text-center text-[11px] text-[var(--text-muted)]">Or continue with</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!oauth.google}
              onClick={() => signIn('google', { callbackUrl: '/dashboard' })}
            >
              {oauth.google ? 'Google' : 'Google (Setup needed)'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!oauth.github}
              onClick={() => signIn('github', { callbackUrl: '/dashboard' })}
            >
              {oauth.github ? 'GitHub' : 'GitHub (Setup needed)'}
            </Button>
          </div>
          {(!oauth.google || !oauth.github) && (
            <div className="flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-400" />
              <span>Email &amp; password sign-up works right away even without OAuth configured.</span>
            </div>
          )}
        </div>

        <p className="text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
          By creating an account, you agree to our{' '}
          <Link href="/terms" className="text-violet-400 hover:underline">
            Terms of Service
          </Link>{' '}
          and{' '}
          <Link href="/privacy" className="text-violet-400 hover:underline">
            Privacy Policy
          </Link>
          .
        </p>

        <p className="text-center text-xs text-[var(--text-muted)]">
          Already have an account?{' '}
          <Link href="/login" className="font-medium text-violet-400 hover:underline">
            Log in
          </Link>
        </p>
      </div>
    </div>
  );
}

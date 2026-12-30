'use client';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Eye, EyeOff, Info, Workflow } from 'lucide-react';
import { ApiWarmup } from '@/components/layout/api-warmup';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface OAuthProvidersState {
  google: boolean;
  github: boolean;
}

export function LoginForm({ initialOAuth }: { initialOAuth: OAuthProvidersState }) {
  const router = useRouter();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<{ email?: string; password?: string }>({});
  const [loading, setLoading] = React.useState(false);
  const [oauth, setOauth] = React.useState<OAuthProvidersState>(initialOAuth);

  React.useEffect(() => {
    let active = true;
    fetch('/api/auth/providers-status', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { providers?: OAuthProvidersState } | null) => {
        if (active && d?.providers) {
          setOauth(d.providers);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const nextFieldErrors: { email?: string; password?: string } = {};
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      nextFieldErrors.email = 'Please enter a valid email address.';
    }
    if (!password) {
      nextFieldErrors.password = 'Please enter your password.';
    }
    setFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;

    setLoading(true);
    try {
      const res = await signIn('credentials', {
        email: trimmedEmail,
        password,
        redirect: false,
      });

      if (res?.error) {
        const code = (res as { code?: string }).code;
        if (code === 'oauth_google') {
          setError(
            'This account uses Google sign-in. Click "Google" below to log in, or use Forgot password to set a password.',
          );
          return;
        }
        if (code === 'oauth_github') {
          setError(
            'This account uses GitHub sign-in. Click "GitHub" below to log in, or use Forgot password to set a password.',
          );
          return;
        }
        setError('Invalid email or password. Please check your details and try again.');
        return;
      }

      const params =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const callbackUrl = params?.get('callbackUrl');
      const target =
        callbackUrl && callbackUrl.startsWith('/') && !callbackUrl.startsWith('//')
          ? callbackUrl
          : '/dashboard';
      router.push(target);
      router.refresh();
    } catch {
      setError('Unable to log in right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  const missingProviders: string[] = [];
  if (!oauth.google) missingProviders.push('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET');
  if (!oauth.github) missingProviders.push('GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET');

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
          <h1 className="text-lg font-semibold tracking-tight">Welcome back</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Log in to your workspace to manage automations.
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
          <div className="space-y-1">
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
          </div>

          <div className="space-y-1.5">
            <label htmlFor="password" className="block text-xs font-medium text-[var(--text-muted)]">
              Password
            </label>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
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
            <div className="flex justify-end pt-0.5">
              <Link href="/forgot-password" className="text-[11px] text-violet-400 hover:underline">
                Forgot password?
              </Link>
            </div>
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Logging in...' : 'Log in'}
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
              title={
                oauth.google
                  ? 'Log in with Google'
                  : 'Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env to enable Google login'
              }
            >
              {oauth.google ? 'Google' : 'Google (Setup needed)'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!oauth.github}
              onClick={() => signIn('github', { callbackUrl: '/dashboard' })}
              title={
                oauth.github
                  ? 'Log in with GitHub'
                  : 'Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in .env to enable GitHub login'
              }
            >
              {oauth.github ? 'GitHub' : 'GitHub (Setup needed)'}
            </Button>
          </div>

          <p className="text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
            Signed up with Google or GitHub? Use Continue with Google / GitHub — you may not have a
            password.
          </p>

          {missingProviders.length > 0 && (
            <div className="flex items-start gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] px-2.5 py-2 text-[11px] leading-relaxed text-[var(--text-muted)]">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet-400" />
              <span>
                To enable OAuth login, set{' '}
                <code className="font-mono text-[var(--text)]">{missingProviders.join(' and ')}</code>{' '}
                in <code className="font-mono text-[var(--text)]">.env</code> and restart the web server.
                Email and password login works without OAuth.
              </span>
            </div>
          )}

          <p className="text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
            By continuing with email, Google, or GitHub, you agree to our{' '}
            <Link href="/terms" className="text-violet-400 hover:underline">
              Terms of Service
            </Link>{' '}
            and{' '}
            <Link href="/privacy" className="text-violet-400 hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </div>

        <p className="text-center text-xs text-[var(--text-muted)]">
          Don&apos;t have an account?{' '}
          <Link href="/register" className="font-medium text-violet-400 hover:underline">
            Create account
          </Link>
        </p>
      </div>
    </div>
  );
}

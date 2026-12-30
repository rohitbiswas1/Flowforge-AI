import type { Metadata } from 'next';
import { getOAuthStatus } from '@/auth';
import { LoginForm } from './login-form';

import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { Eye, EyeOff, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export const metadata: Metadata = {
  title: 'Log In',
};

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPassword, setShowPassword] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [oauth, setOauth] = React.useState<{ google: boolean; github: boolean }>({
    google: false,
    github: false,
  });

  React.useEffect(() => {
    fetch('/api/auth/providers-status')
      .then((r) => r.json())
      .then((d: { providers?: { google: boolean; github: boolean } }) => {
        if (d.providers) setOauth(d.providers);
      })
      .catch(() => {});
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await signIn('credentials', {
        email: email.trim().toLowerCase(),
        password,
        redirect: false,
      });

      if (res?.error) {
        setError('Invalid email or password. Please check your credentials and try again.');
        return;
      }

      router.push('/dashboard');
      router.refresh();
    } catch {
      setError('Unable to sign in right now. Please try again.');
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
          <h1 className="text-lg font-semibold tracking-tight">Welcome back</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Sign in to your workspace to manage automations.
          </p>
        </div>

        {error && (
          <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
            {error}
          </div>
        )}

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
                onChange={(e) => setPassword(e.target.value)}
                required
                className="h-9 w-full rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 pr-9 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)]/60 focus:border-violet-500 focus:outline-none focus:ring-1 focus:ring-violet-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((p) => !p)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-2.5 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? 'Signing in...' : 'Sign in'}
          </Button>
        </form>

        {(oauth.google || oauth.github) && (
          <div className="space-y-2 border-t border-[var(--border)] pt-4">
            <p className="text-center text-[11px] text-[var(--text-muted)]">Or continue with</p>
            <div className="grid grid-cols-2 gap-2">
              {oauth.google && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => signIn('google', { callbackUrl: '/dashboard' })}
                  title="Sign in with Google"
                >
                  Google
                </Button>
              )}
              {oauth.github && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => signIn('github', { callbackUrl: '/dashboard' })}
                  title="Sign in with GitHub"
                >
                  GitHub
                </Button>
              )}
            </div>
          </div>
        )}

        <p className="text-center text-xs text-[var(--text-muted)]">
          Don&apos;t have an account?{' '}
          <Link href="/register" className="font-medium text-violet-400 hover:underline">
            Create one
          </Link>
        </p>
      </div>
    </div>
  );
}

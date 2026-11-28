'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, ExternalLink, Link2Off, Mail, ShieldCheck } from 'lucide-react';
import { useApp } from '@/components/providers/app-provider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';

interface AccountStatusResponse {
  currentEmail: string;
  hasPassword: boolean;
  linkedAccounts: Array<{ id: string; provider: string; providerAccountId: string }>;
  googleOAuthConfigured: boolean;
  pendingRequest: {
    id: string;
    newEmail: string;
    emailVerifiedAt: string | null;
    linkGoogle: boolean;
    googleAccountId: string | null;
    googleEmail: string | null;
    expiresAt: string;
  } | null;
}

export function AccountEmailCard() {
  const router = useRouter();
  const { toast } = useApp();

  const [status, setStatus] = React.useState<AccountStatusResponse | null>(null);
  const [modalOpen, setModalOpen] = React.useState(false);

  const [newEmail, setNewEmail] = React.useState('');
  const [currentPassword, setCurrentPassword] = React.useState('');
  const [reauthConfirmed, setReauthConfirmed] = React.useState(false);
  const [linkGoogle, setLinkGoogle] = React.useState(false);

  const [requestId, setRequestId] = React.useState<string | null>(null);
  const [pendingNewEmail, setPendingNewEmail] = React.useState('');
  const [devCode, setDevCode] = React.useState<string | null>(null);
  const [codeInput, setCodeInput] = React.useState('');
  const [emailVerified, setEmailVerified] = React.useState(false);
  const [googleVerifiedEmail, setGoogleVerifiedEmail] = React.useState<string | null>(null);
  const [explicitConfirm, setExplicitConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const loadStatus = React.useCallback(async () => {
    const res = await fetch('/api/backend/auth/email-change/status', { cache: 'no-store' });
    if (res.ok) {
      const body = (await res.json()) as AccountStatusResponse;
      setStatus(body);
      if (body.pendingRequest) {
        setRequestId(body.pendingRequest.id);
        setPendingNewEmail(body.pendingRequest.newEmail);
        setEmailVerified(Boolean(body.pendingRequest.emailVerifiedAt));
        setGoogleVerifiedEmail(body.pendingRequest.googleEmail);
        setLinkGoogle(body.pendingRequest.linkGoogle);
      }
    }
  }, []);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  React.useEffect(() => {
    if (modalOpen) {
      void loadStatus();
    }
  }, [modalOpen, loadStatus]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const reqParam = params.get('email_change_request');
    const googleVerified = params.get('google_verified');
    const oauthError = params.get('oauth_error');
    if (reqParam && googleVerified === '1') {
      setModalOpen(true);
      toast('Google account verified. Review and confirm to finalize.', 'success');
    } else if (oauthError) {
      toast(`Google linking failed: ${oauthError}`, 'error');
    }
  }, [toast]);

  function resetModalState() {
    setError(null);
    setNewEmail('');
    setCurrentPassword('');
    setReauthConfirmed(false);
    setCodeInput('');
    setDevCode(null);
    setExplicitConfirm(false);
  }

  async function handleInitiate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/backend/auth/email-change/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newEmail: newEmail.trim(),
          ...(status?.hasPassword ? { currentPassword } : { reauthConfirmed }),
          linkGoogle,
        }),
      });
      const body = (await res.json()) as {
        request?: { id: string; newEmail: string; linkGoogle: boolean };
        devVerificationCode?: string;
        error?: { message?: string };
      };
      if (!res.ok || !body.request) {
        setError(body.error?.message ?? 'Failed to start email change.');
        return;
      }
      setRequestId(body.request.id);
      setPendingNewEmail(body.request.newEmail);
      setDevCode(body.devVerificationCode ?? null);
      setEmailVerified(false);
      setGoogleVerifiedEmail(null);
      setCurrentPassword('');
      toast('Reauthenticated. Please verify your new email address.', 'success');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!requestId) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/backend/auth/email-change/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, code: codeInput.trim() }),
      });
      const body = (await res.json()) as { verified?: boolean; error?: { message?: string } };
      if (!res.ok || !body.verified) {
        setError(body.error?.message ?? 'Invalid verification code.');
        return;
      }
      setEmailVerified(true);
      toast('Email verified. Confirm below to update your account.', 'success');
    } finally {
      setBusy(false);
    }
  }

  async function handleStartGoogleLink() {
    if (!requestId) return;
    setError(null);
    const res = await fetch(`/api/backend/auth/email-change/${requestId}/google/start`, {
      cache: 'no-store',
    });
    const body = (await res.json()) as { authorizeUrl?: string; error?: { message?: string } };
    if (!res.ok || !body.authorizeUrl) {
      setError(body.error?.message ?? 'Google OAuth is not configured.');
      return;
    }
    window.location.href = body.authorizeUrl;
  }

  async function handleConfirm() {
    if (!requestId || !explicitConfirm) return;
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/backend/auth/email-change/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId, explicitConfirm: true }),
      });
      const body = (await res.json()) as { updated?: boolean; error?: { message?: string } };
      if (!res.ok || !body.updated) {
        setError(body.error?.message ?? 'Failed to confirm email change.');
        return;
      }
      setModalOpen(false);
      setRequestId(null);
      resetModalState();
      await loadStatus();
      router.refresh();
      toast('Login email updated without losing any workspace data', 'success');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelPending() {
    if (requestId) {
      await fetch(`/api/backend/auth/email-change/${requestId}`, { method: 'DELETE' });
    }
    setRequestId(null);
    setEmailVerified(false);
    setGoogleVerifiedEmail(null);
    resetModalState();
    setModalOpen(false);
  }

  async function handleUnlinkGoogle() {
    const res = await fetch('/api/backend/auth/accounts/google', { method: 'DELETE' });
    if (!res.ok) {
      const err = (await res.json()) as { error?: { message?: string } };
      toast(err.error?.message ?? 'Failed to unlink Google account', 'error');
      return;
    }
    toast('Google account unlinked', 'success');
    await loadStatus();
  }

  const googleAccount = status?.linkedAccounts.find((a) => a.provider === 'google');

  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Account</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Manage your login email and linked Google account while preserving your workspace ID and
            data.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setError(null);
            setModalOpen(true);
          }}
        >
          <Mail className="h-3.5 w-3.5" /> Change Email
        </Button>
      </div>

      <div className="grid gap-3 rounded-md border border-[var(--border)] bg-[var(--surface-elevated)] p-3.5 text-xs sm:grid-cols-2">
        <div>
          <span className="text-[11px] text-[var(--text-muted)]">Current Login Email</span>
          <p className="mt-0.5 font-medium">{status?.currentEmail ?? 'Loading...'}</p>
        </div>
        <div className="flex items-center justify-between gap-2">
          <div>
            <span className="text-[11px] text-[var(--text-muted)]">Google Account</span>
            <div className="mt-0.5 flex items-center gap-1.5">
              {googleAccount ? (
                <Badge tone="emerald">
                  <CheckCircle2 className="mr-1 h-3 w-3" /> Linked
                </Badge>
              ) : (
                <Badge tone="neutral">Not linked</Badge>
              )}
            </div>
          </div>
          {googleAccount && status?.hasPassword && (
            <Button size="sm" variant="ghost" onClick={() => void handleUnlinkGoogle()}>
              <Link2Off className="h-3.5 w-3.5" /> Unlink
            </Button>
          )}
        </div>
      </div>

      <Dialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Change Account Email"
        description="Your User ID, workspaces, encrypted credentials, workflows, and executions will remain intact."
      >
        <div className="space-y-4 text-xs">
          {error && (
            <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-400">
              {error}
            </div>
          )}

          {!requestId ? (
            <form onSubmit={handleInitiate} className="space-y-3">
              <Input
                label="New Email Address"
                type="email"
                placeholder="new.email@example.com"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
              />

              {status?.hasPassword ? (
                <Input
                  label="Current Password (Reauthentication)"
                  type="password"
                  placeholder="Enter your current password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              ) : (
                <label className="flex items-center gap-2 rounded-md border border-[var(--border)] p-2.5">
                  <input
                    type="checkbox"
                    checked={reauthConfirmed}
                    onChange={(e) => setReauthConfirmed(e.target.checked)}
                    required
                  />
                  <span>I confirm my active authenticated session to change my email.</span>
                </label>
              )}

              <label className="flex items-center gap-2 rounded-md border border-[var(--border)] p-2.5">
                <input
                  type="checkbox"
                  checked={linkGoogle}
                  onChange={(e) => setLinkGoogle(e.target.checked)}
                />
                <span>
                  Also verify &amp; link a Google account for this email{' '}
                  {!status?.googleOAuthConfigured && '(requires GOOGLE_CLIENT_ID in .env)'}
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy ? 'Verifying...' : 'Continue'}
                </Button>
              </div>
            </form>
          ) : !emailVerified ? (
            <div className="space-y-3">
              <div className="rounded-md border border-violet-500/30 bg-violet-500/5 p-3">
                <p className="font-medium">Step 2: Verify {pendingNewEmail}</p>
                {devCode && (
                  <p className="mt-1 font-mono text-[11px] text-violet-300">
                    Local Dev Verification Code: <strong>{devCode}</strong>
                  </p>
                )}
              </div>

              {linkGoogle && status?.googleOAuthConfigured && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => void handleStartGoogleLink()}
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Verify &amp; Link Google Account
                </Button>
              )}

              <form onSubmit={handleVerifyCode} className="space-y-3">
                <Input
                  label="6-Digit Verification Code"
                  placeholder="123456"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                  required
                />
                <div className="flex justify-between gap-2">
                  <Button type="button" variant="ghost" onClick={() => void handleCancelPending()}>
                    Cancel Request
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {busy ? 'Checking...' : 'Verify Email'}
                  </Button>
                </div>
              </form>
            </div>
          ) : (
            <div className="space-y-3">
              {linkGoogle && !googleVerifiedEmail ? (
                <div className="space-y-2.5 rounded-md border border-violet-500/30 bg-violet-500/5 p-3">
                  <p className="font-medium">
                    Step 2b: Verify &amp; Link Google Account ({pendingNewEmail})
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Your email code is verified. Complete Google OAuth verification to link{' '}
                    <strong>{pendingNewEmail}</strong> before confirming.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => void handleStartGoogleLink()}
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Verify &amp; Link Google Account
                  </Button>
                </div>
              ) : (
                <div className="flex items-start gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-300">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <p className="font-medium">Ready to switch login email to {pendingNewEmail}</p>
                    {googleVerifiedEmail && (
                      <p className="mt-0.5 text-[11px]">
                        Verified Google account: {googleVerifiedEmail}
                      </p>
                    )}
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 rounded-md border border-[var(--border)] p-2.5">
                <input
                  type="checkbox"
                  checked={explicitConfirm}
                  onChange={(e) => setExplicitConfirm(e.target.checked)}
                />
                <span>
                  I explicitly confirm changing my login email to <strong>{pendingNewEmail}</strong>.
                </span>
              </label>

              <div className="flex justify-between gap-2 pt-1">
                <Button type="button" variant="ghost" onClick={() => void handleCancelPending()}>
                  Cancel Request
                </Button>
                <Button
                  type="button"
                  disabled={!explicitConfirm || (linkGoogle && !googleVerifiedEmail) || busy}
                  onClick={() => void handleConfirm()}
                >
                  {busy ? 'Updating...' : 'Confirm Email Change'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Dialog>
    </Card>
  );
}

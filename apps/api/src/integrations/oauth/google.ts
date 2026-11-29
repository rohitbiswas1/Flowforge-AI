import crypto from 'node:crypto';
import { decryptSecret, encryptSecret, maskSecret, prisma } from '@flowforge/database';
import type { AppEnv } from '../../config/env.js';
import { ApiError } from '../../middleware/error.js';

export interface OAuthTokenPayload {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  scope?: string;
  expiresAt?: string;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export async function createOAuthStateRecord(params: {
  provider: string;
  workspaceId: string;
  userId: string;
  scopes: string[];
  redirectTo?: string;
}): Promise<{ state: string; codeVerifier: string; codeChallenge: string }> {
  const state = crypto.randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

  await prisma.oAuthState.create({
    data: {
      state,
      provider: params.provider,
      workspaceId: params.workspaceId,
      userId: params.userId,
      codeVerifier,
      scopes: params.scopes,
      redirectTo: params.redirectTo ?? null,
      expiresAt,
    },
  });

  return { state, codeVerifier, codeChallenge };
}

export async function consumeOAuthStateRecord(state: string, expectedProvider?: string) {
  const existing = await prisma.oAuthState.findUnique({ where: { state } });
  if (!existing) {
    throw new ApiError(400, 'INVALID_OAUTH_STATE', 'Invalid or unknown OAuth state parameter.');
  }
  if (expectedProvider && existing.provider !== expectedProvider) {
    throw new ApiError(400, 'INVALID_OAUTH_STATE', 'OAuth state provider mismatch.');
  }
  if (existing.usedAt) {
    throw new ApiError(400, 'OAUTH_STATE_REUSED', 'OAuth state has already been used.');
  }
  if (existing.expiresAt.getTime() < Date.now()) {
    throw new ApiError(400, 'OAUTH_STATE_EXPIRED', 'OAuth state has expired. Please restart authorization.');
  }

  // Atomic single-use update to prevent replay races
  const updated = await prisma.oAuthState.updateMany({
    where: { id: existing.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (updated.count !== 1) {
    throw new ApiError(400, 'OAUTH_STATE_REUSED', 'OAuth state has already been consumed.');
  }

  return existing;
}

export function buildGoogleAuthorizeUrl(params: {
  env: AppEnv;
  state: string;
  codeChallenge: string;
  scopes: string[];
}): string {
  if (!params.env.GOOGLE_CLIENT_ID || !params.env.GOOGLE_CLIENT_SECRET) {
    throw new ApiError(
      400,
      'GOOGLE_OAUTH_NOT_CONFIGURED',
      'Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.',
    );
  }
  const redirectUri = `${params.env.API_URL}/api/v1/oauth/google/callback`;
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', params.env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', params.scopes.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export function buildGithubAuthorizeUrl(params: {
  env: AppEnv;
  state: string;
  scopes: string[];
}): string {
  if (!params.env.GITHUB_CLIENT_ID || !params.env.GITHUB_CLIENT_SECRET) {
    throw new ApiError(
      400,
      'GITHUB_OAUTH_NOT_CONFIGURED',
      'GitHub OAuth is not configured on this server. Use a Fine-Grained Personal Access Token instead.',
    );
  }
  const redirectUri = `${params.env.API_URL}/api/v1/oauth/github/callback`;
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', params.env.GITHUB_CLIENT_ID);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', params.scopes.join(' '));
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeGoogleCode(params: {
  env: AppEnv;
  code: string;
  codeVerifier: string;
  fetchFn?: typeof fetch;
}): Promise<OAuthTokenPayload & { email?: string; name?: string; sub?: string }> {
  const fetchFn = params.fetchFn ?? fetch;
  const redirectUri = `${params.env.API_URL}/api/v1/oauth/google/callback`;
  const body = new URLSearchParams({
    client_id: params.env.GOOGLE_CLIENT_ID ?? '',
    client_secret: params.env.GOOGLE_CLIENT_SECRET ?? '',
    code: params.code,
    code_verifier: params.codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });

  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    token_type?: string;
    error?: string;
    error_description?: string;
  };

  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new ApiError(
      400,
      'OAUTH_EXCHANGE_FAILED',
      tokenJson.error_description || tokenJson.error || 'Failed to exchange Google authorization code.',
    );
  }

  let email: string | undefined;
  let name: string | undefined;
  let sub: string | undefined;
  try {
    const userRes = await fetchFn('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (userRes.ok) {
      const userJson = (await userRes.json()) as { email?: string; name?: string; sub?: string };
      email = userJson.email;
      name = userJson.name;
      sub = userJson.sub;
    }
  } catch {
    // Non-fatal if userinfo fails
  }

  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    tokenType: tokenJson.token_type,
    scope: tokenJson.scope,
    expiresAt: tokenJson.expires_in
      ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
      : undefined,
    email,
    name,
    sub,
  };
}

// Concurrent refresh protection keyed by credentialId
const inFlightRefreshes = new Map<string, Promise<string>>();

export async function getValidGoogleAccessToken(params: {
  credentialId: string;
  encryptionKey: string;
  clientId?: string;
  clientSecret?: string;
  forceRefresh?: boolean;
  fetchFn?: typeof fetch;
}): Promise<string> {
  const cred = await prisma.credential.findUnique({ where: { id: params.credentialId } });
  if (!cred) {
    throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Google credential not found.');
  }

  const decrypted = decryptSecret(
    { encryptedData: cred.encryptedData, iv: cred.iv, authTag: cred.authTag },
    params.encryptionKey,
  );

  let parsed: OAuthTokenPayload;
  try {
    parsed = JSON.parse(decrypted) as OAuthTokenPayload;
  } catch {
    // Plain access token stored manually
    return decrypted;
  }

  const rawExpiresMs = parsed.expiresAt
    ? Date.parse(parsed.expiresAt)
    : cred.tokenExpiresAt
      ? cred.tokenExpiresAt.getTime()
      : Infinity;
  const expiresAtMs = Number.isNaN(rawExpiresMs) ? 0 : rawExpiresMs;

  if (!params.forceRefresh && parsed.accessToken && expiresAtMs - Date.now() > 120_000) {
    return parsed.accessToken;
  }

  if (!parsed.refreshToken) {
    await prisma.credential.update({
      where: { id: cred.id },
      data: { healthStatus: 'EXPIRED', lastError: 'OAuth access token expired and no refresh token is stored.' },
    });
    throw new ApiError(
      401,
      'OAUTH_TOKEN_EXPIRED',
      'Google OAuth token expired and cannot be refreshed. Please reconnect your account.',
    );
  }

  if (!params.fetchFn && (!params.clientId || !params.clientSecret)) {
    throw new ApiError(
      500,
      'OAUTH_CLIENT_NOT_CONFIGURED',
      'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required to auto-refresh Google OAuth tokens.',
    );
  }

  const existingRefresh = inFlightRefreshes.get(cred.id);
  if (existingRefresh) {
    return existingRefresh;
  }

  const refreshPromise = (async () => {
    try {
      const fetchFn = params.fetchFn ?? fetch;
      const body = new URLSearchParams({
        client_id: params.clientId ?? '',
        client_secret: params.clientSecret ?? '',
        refresh_token: parsed.refreshToken!,
        grant_type: 'refresh_token',
      });
      const res = await fetchFn('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        error?: string;
      };

      if (!res.ok || !data.access_token) {
        const isRevoked = data.error === 'invalid_grant';
        await prisma.credential.update({
          where: { id: cred.id },
          data: {
            healthStatus: isRevoked ? 'REVOKED' : 'EXPIRED',
            lastError: data.error || 'Failed to refresh Google OAuth token.',
          },
        });
        throw new ApiError(
          401,
          isRevoked ? 'OAUTH_TOKEN_REVOKED' : 'OAUTH_REFRESH_FAILED',
          'Google OAuth access expired or was revoked. Please reconnect your account.',
        );
      }

      const nextExpiresAt = data.expires_in
        ? new Date(Date.now() + data.expires_in * 1000)
        : undefined;
      const nextPayload: OAuthTokenPayload = {
        ...parsed,
        accessToken: data.access_token,
        refreshToken: data.refresh_token ?? parsed.refreshToken,
        scope: data.scope ?? parsed.scope,
        expiresAt: nextExpiresAt?.toISOString(),
      };
      const serialized = JSON.stringify(nextPayload);
      const encrypted = encryptSecret(serialized, params.encryptionKey);

      await prisma.credential.update({
        where: { id: cred.id },
        data: {
          encryptedData: encrypted.encryptedData,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedPreview: maskSecret(data.access_token),
          tokenExpiresAt: nextExpiresAt ?? cred.tokenExpiresAt,
          healthStatus: 'HEALTHY',
          lastError: null,
          lastVerifiedAt: new Date(),
        },
      });

      return data.access_token;
    } finally {
      inFlightRefreshes.delete(cred.id);
    }
  })();

  inFlightRefreshes.set(cred.id, refreshPromise);
  return refreshPromise;
}

export async function revokeGoogleToken(token: string, fetchFn: typeof fetch = fetch): Promise<void> {
  try {
    await fetchFn('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
    });
  } catch {
    // Best-effort remote revocation
  }
}

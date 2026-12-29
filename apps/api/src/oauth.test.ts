import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { prisma } from '@flowforge/database';
import { createApp } from './app.js';
import { getAppBaseUrl, loadEnv, validateEnv } from './config/env.js';

const baseEnv = loadEnv();
const env = validateEnv({
  ...process.env,
  NODE_ENV: 'test',
  API_URL: 'http://localhost:4000',
  APP_URL: 'http://localhost:3002',
  CORS_ORIGIN: 'http://localhost:3002',
  GOOGLE_CLIENT_ID: 'test-google-client-id',
  GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  AUTH_SECRET: baseEnv.AUTH_SECRET,
  ENCRYPTION_KEY: baseEnv.ENCRYPTION_KEY,
});

describe('Google OAuth Redirect & Gmail Scope Verification', () => {
  let server: Server;
  let baseUrl = '';
  let token = '';
  let workspaceId = '';
  let ownerId = '';

  beforeAll(async () => {
    const app = createApp(env);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await prisma.user.create({
      data: {
        email: `oauth-test-${Date.now()}@flowforge.local`,
        name: 'OAuth Tester',
        passwordHash: 'hashed',
      },
    });
    ownerId = owner.id;

    const ws = await prisma.workspace.create({
      data: {
        name: 'OAuth Workspace',
        slug: `oauth-ws-${Date.now()}`,
        members: { create: { userId: ownerId, role: 'OWNER' } },
      },
    });
    workspaceId = ws.id;

    token = await new SignJWT({ sub: ownerId, email: owner.email, name: owner.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(env.AUTH_SECRET));
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
    }
    if (ownerId) {
      await prisma.user.delete({ where: { id: ownerId } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('defaults app base URL to port 3002 and respects APP_URL', () => {
    const defaultEnv = validateEnv({ NODE_ENV: 'development' });
    expect(getAppBaseUrl(defaultEnv)).toBe('http://localhost:3002');
    expect(getAppBaseUrl(env)).toBe('http://localhost:3002');
  });

  it('requests gmail.compose scope with forced consent and preserves origin on callback redirect', async () => {
    const startRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/oauth/gmail/start?redirectOrigin=${encodeURIComponent('http://localhost:3002')}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { authorizeUrl: string; state: string };

    const authUrl = new URL(startBody.authorizeUrl);
    const requestedScopes = (authUrl.searchParams.get('scope') ?? '').split(' ');
    expect(requestedScopes).toContain('https://www.googleapis.com/auth/gmail.compose');
    expect(authUrl.searchParams.get('prompt')).toBe('consent');
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:4000/api/v1/oauth/google/callback');

    // Error callback must redirect back to the origin that started the flow (3002), not 3000
    const errCbRes = await fetch(
      `${baseUrl}/api/v1/oauth/google/callback?error=access_denied&state=${encodeURIComponent(startBody.state)}`,
      { redirect: 'manual' },
    );
    expect(errCbRes.status).toBe(302);
    expect(errCbRes.headers.get('location')).toBe(
      'http://localhost:3002/credentials?oauth_error=access_denied',
    );
  });

  it('rejects Gmail callback with INSUFFICIENT_SCOPES if Google did not grant gmail scope', async () => {
    const startRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/oauth/gmail/start?redirectOrigin=${encodeURIComponent('http://localhost:3002')}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );
    const { state } = (await startRes.json()) as { state: string };

    const originalFetch = globalThis.fetch;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.mock-access',
            refresh_token: '1//mock-refresh',
            expires_in: 3600,
            scope: 'openid email profile https://www.googleapis.com/auth/spreadsheets',
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://www.googleapis.com/oauth2/v3/userinfo') {
        return new Response(
          JSON.stringify({ sub: 'google-sub-1', email: 'user@example.com', name: 'Test User' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    });

    try {
      const cbRes = await fetch(
        `${baseUrl}/api/v1/oauth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
        { redirect: 'manual' },
      );
      expect(cbRes.status).toBe(302);
      const location = cbRes.headers.get('location') ?? '';
      expect(location.startsWith('http://localhost:3002/credentials?oauth_error=')).toBe(true);
      expect(decodeURIComponent(location)).toContain('gmail.compose');

      const cred = await prisma.credential.findFirst({
        where: { workspaceId, provider: 'gmail' },
      });
      expect(cred?.healthStatus).toBe('INSUFFICIENT_SCOPES');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

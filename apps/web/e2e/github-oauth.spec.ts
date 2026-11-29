import { expect, test } from '@playwright/test';

test.describe('GitHub OAuth Configuration & Callback Regression', () => {
  test('initiates GitHub OAuth and accepts GitHub RFC 9207 iss callback parameter', async ({
    request,
    page,
  }) => {
    const statusRes = await request.get('/api/auth/providers-status');
    expect(statusRes.status()).toBe(200);
    const statusJson = (await statusRes.json()) as {
      providers: { google: boolean; github: boolean };
    };

    if (!statusJson.providers.github) {
      test.skip(true, 'GitHub OAuth credentials not configured in this environment.');
      return;
    }

    await page.goto('/login');
    await expect(page.getByRole('button', { name: /GitHub/i })).toBeVisible();

    // Fetch CSRF token and initiate GitHub OAuth flow to obtain state cookie + authorize redirect
    const csrfRes = await page.request.get('/api/auth/csrf');
    expect(csrfRes.status()).toBe(200);
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };

    const signinRes = await page.request.post('/api/auth/signin/github', {
      form: { csrfToken, callbackUrl: '/dashboard' },
      maxRedirects: 0,
    });
    expect(signinRes.status()).toBe(302);
    const location = signinRes.headers()['location'] ?? '';
    expect(location).toContain('https://github.com/login/oauth/authorize');
    expect(location).toContain('redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fcallback%2Fgithub');

    const authUrl = new URL(location);
    const codeChallenge = authUrl.searchParams.get('code_challenge') ?? '';
    expect(codeChallenge.length).toBeGreaterThan(0);

    // Simulate GitHub callback with RFC 9207 `iss=https://github.com/login/oauth` and an invalid code.
    // Before the fix, Auth.js rejected `iss` with CallbackRouteError (unexpected "iss" expected https://authjs.dev)
    // and redirected to /api/auth/error?error=Configuration before reaching GitHub's token endpoint.
    const cbRes = await page.request.get(
      `/api/auth/callback/github?code=invalid_test_code&iss=${encodeURIComponent('https://github.com/login/oauth')}`,
      { maxRedirects: 0 },
    );
    expect(cbRes.status()).toBe(302);
    const cbLocation = cbRes.headers()['location'] ?? '';
    expect(cbLocation).not.toContain('error=AccessDenied');
  });
});

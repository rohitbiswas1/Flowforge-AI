import { Router, type Request, type Response, type NextFunction } from 'express';
import { encryptSecret, IntegrationStatus, maskSecret, prisma, WorkspaceRole } from '@flowforge/database';
import { getIntegrationDefinition } from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import {
  buildGithubAuthorizeUrl,
  buildGoogleAuthorizeUrl,
  consumeOAuthStateRecord,
  createOAuthStateRecord,
  exchangeGoogleCode,
} from '../integrations/oauth/google.js';

export function createOAuthWorkspaceRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get(
    '/:provider/start',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const provider = req.params.provider as string;
        const workspaceId = req.workspace!.workspaceId;
        const def = getIntegrationDefinition(provider);
        if (!def || !def.authMethods.includes('oauth2')) {
          throw new ApiError(400, 'OAUTH_NOT_SUPPORTED', `OAuth is not supported for "${provider}".`);
        }

        const { state, codeChallenge } = await createOAuthStateRecord({
          provider,
          workspaceId,
          userId: req.authUser!.id,
          scopes: def.oauthScopes,
        });

        const authorizeUrl =
          provider === 'github'
            ? buildGithubAuthorizeUrl({ env, state, scopes: def.oauthScopes })
            : buildGoogleAuthorizeUrl({
                env,
                state,
                codeChallenge,
                scopes: def.oauthScopes,
              });

        res.json({ authorizeUrl, state, provider });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

export function createOAuthCallbackRouter(env: AppEnv) {
  const router = Router();

  router.get('/google/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

    if (oauthError) {
      res.redirect(`${env.CORS_ORIGIN}/credentials?oauth_error=${encodeURIComponent(oauthError)}`);
      return;
    }
    if (!code || !state) {
      res.redirect(`${env.CORS_ORIGIN}/credentials?oauth_error=missing_code_or_state`);
      return;
    }

    try {
      const stateRecord = await consumeOAuthStateRecord(state);
      const tokenPayload = await exchangeGoogleCode({
        env,
        code,
        codeVerifier: stateRecord.codeVerifier,
      });

      const serialized = JSON.stringify({
        accessToken: tokenPayload.accessToken,
        refreshToken: tokenPayload.refreshToken,
        tokenType: tokenPayload.tokenType,
        scope: tokenPayload.scope,
        expiresAt: tokenPayload.expiresAt,
      });
      const encrypted = encryptSecret(serialized, env.ENCRYPTION_KEY);
      const masked = maskSecret(tokenPayload.accessToken);
      const scopes = tokenPayload.scope
        ? tokenPayload.scope.split(' ').filter(Boolean)
        : stateRecord.scopes;

      const labelPrefix = stateRecord.provider === 'gmail' ? 'Gmail' : 'Google Sheets';
      const credName = `${labelPrefix} (${tokenPayload.email || stateRecord.userId.slice(0, 8)})`;

      const existing = await prisma.credential.findUnique({
        where: { workspaceId_name: { workspaceId: stateRecord.workspaceId, name: credName } },
      });

      const credential = existing
        ? await prisma.credential.update({
            where: { id: existing.id },
            data: {
              authType: 'oauth2',
              encryptedData: encrypted.encryptedData,
              iv: encrypted.iv,
              authTag: encrypted.authTag,
              maskedPreview: masked,
              healthStatus: 'HEALTHY',
              lastError: null,
              scopes,
              accountEmail: tokenPayload.email ?? null,
              accountName: tokenPayload.name ?? null,
              externalAccountId: tokenPayload.sub ?? null,
              tokenExpiresAt: tokenPayload.expiresAt ? new Date(tokenPayload.expiresAt) : null,
              lastVerifiedAt: new Date(),
            },
          })
        : await prisma.credential.create({
            data: {
              workspaceId: stateRecord.workspaceId,
              createdById: stateRecord.userId,
              name: credName,
              provider: stateRecord.provider,
              authType: 'oauth2',
              encryptedData: encrypted.encryptedData,
              iv: encrypted.iv,
              authTag: encrypted.authTag,
              maskedPreview: masked,
              healthStatus: 'HEALTHY',
              scopes,
              accountEmail: tokenPayload.email ?? null,
              accountName: tokenPayload.name ?? null,
              externalAccountId: tokenPayload.sub ?? null,
              tokenExpiresAt: tokenPayload.expiresAt ? new Date(tokenPayload.expiresAt) : null,
              lastVerifiedAt: new Date(),
            },
          });

      await prisma.integration.upsert({
        where: {
          workspaceId_provider: {
            workspaceId: stateRecord.workspaceId,
            provider: stateRecord.provider,
          },
        },
        create: {
          workspaceId: stateRecord.workspaceId,
          provider: stateRecord.provider,
          name: labelPrefix,
          status: IntegrationStatus.CONNECTED,
          credentialId: credential.id,
          lastCheckedAt: new Date(),
        },
        update: {
          status: IntegrationStatus.CONNECTED,
          credentialId: credential.id,
          lastCheckedAt: new Date(),
        },
      });

      await recordAuditLog({
        workspaceId: stateRecord.workspaceId,
        userId: stateRecord.userId,
        action: 'oauth.connect',
        resourceType: 'credential',
        resourceId: credential.id,
        details: { provider: stateRecord.provider, accountEmail: tokenPayload.email },
        ipAddress: req.ip,
      });

      res.redirect(`${env.CORS_ORIGIN}/credentials?connected=${encodeURIComponent(stateRecord.provider)}`);
    } catch (err) {
      const msg = (err as Error)?.message ?? 'oauth_failed';
      res.redirect(`${env.CORS_ORIGIN}/credentials?oauth_error=${encodeURIComponent(msg)}`);
    }
  });

  router.get('/github/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code || !state) {
      res.redirect(`${env.CORS_ORIGIN}/credentials?oauth_error=missing_code_or_state`);
      return;
    }

    try {
      const stateRecord = await consumeOAuthStateRecord(state, 'github');
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID ?? '',
          client_secret: env.GITHUB_CLIENT_SECRET ?? '',
          code,
        }),
      });
      const tokenJson = (await tokenRes.json()) as {
        access_token?: string;
        scope?: string;
        error?: string;
      };
      if (!tokenRes.ok || !tokenJson.access_token) {
        throw new Error(tokenJson.error || 'GitHub OAuth token exchange failed.');
      }

      const encrypted = encryptSecret(tokenJson.access_token, env.ENCRYPTION_KEY);
      const masked = maskSecret(tokenJson.access_token);
      const scopes = tokenJson.scope ? tokenJson.scope.split(',').filter(Boolean) : [];
      const credName = `GitHub OAuth (${stateRecord.userId.slice(0, 8)})`;

      const credential = await prisma.credential.create({
        data: {
          workspaceId: stateRecord.workspaceId,
          createdById: stateRecord.userId,
          name: credName,
          provider: 'github',
          authType: 'oauth2',
          encryptedData: encrypted.encryptedData,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedPreview: masked,
          healthStatus: 'HEALTHY',
          scopes,
          lastVerifiedAt: new Date(),
        },
      });

      await prisma.integration.upsert({
        where: { workspaceId_provider: { workspaceId: stateRecord.workspaceId, provider: 'github' } },
        create: {
          workspaceId: stateRecord.workspaceId,
          provider: 'github',
          name: 'GitHub',
          status: IntegrationStatus.CONNECTED,
          credentialId: credential.id,
          lastCheckedAt: new Date(),
        },
        update: {
          status: IntegrationStatus.CONNECTED,
          credentialId: credential.id,
          lastCheckedAt: new Date(),
        },
      });

      res.redirect(`${env.CORS_ORIGIN}/credentials?connected=github`);
    } catch (err) {
      const msg = (err as Error)?.message ?? 'github_oauth_failed';
      res.redirect(`${env.CORS_ORIGIN}/credentials?oauth_error=${encodeURIComponent(msg)}`);
    }
  });

  return router;
}

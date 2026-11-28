import { Router, type Request, type Response, type NextFunction } from 'express';
import { IntegrationStatus, prisma, WorkspaceRole } from '@flowforge/database';
import { INTEGRATION_DEFINITIONS } from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import { verifyWorkspaceCredential } from '../integrations/registry.js';

export function createIntegrationsRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const [records, credentials] = await Promise.all([
        prisma.integration.findMany({ where: { workspaceId } }),
        prisma.credential.findMany({
          where: { workspaceId },
          select: {
            id: true,
            provider: true,
            name: true,
            healthStatus: true,
            accountEmail: true,
            accountName: true,
            lastVerifiedAt: true,
          },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      const recordMap = new Map(records.map((r) => [r.provider, r]));

      const integrations = INTEGRATION_DEFINITIONS.map((item) => {
        const saved = recordMap.get(item.provider);
        const matchingCreds = credentials.filter((c) => c.provider === item.provider);
        const healthyCred = matchingCreds.find((c) => c.healthStatus === 'HEALTHY');

        let status: IntegrationStatus = IntegrationStatus.NOT_CONNECTED;
        if (item.comingSoon) {
          status = IntegrationStatus.COMING_SOON;
        } else if (healthyCred) {
          status = IntegrationStatus.CONNECTED;
        } else if (saved) {
          status = saved.status;
        } else if (matchingCreds.length > 0) {
          status = IntegrationStatus.CONFIGURATION_REQUIRED;
        }

        const oauthConfigured =
          item.provider === 'google_sheets' || item.provider === 'gmail'
            ? Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)
            : item.provider === 'github'
              ? Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET)
              : false;

        return {
          ...item,
          authType: item.defaultAuthType,
          status,
          oauthConfigured,
          credentialCount: matchingCreds.length,
          credentials: matchingCreds,
          lastCheckedAt: saved?.lastCheckedAt ?? matchingCreds[0]?.lastVerifiedAt ?? null,
        };
      });

      res.json({ integrations });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:provider/verify', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const provider = req.params.provider as string;
      const latestCred = await prisma.credential.findFirst({
        where: { workspaceId, provider },
        orderBy: { createdAt: 'desc' },
      });
      if (!latestCred) {
        throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', `No ${provider} credential found to verify.`);
      }

      const verification = await verifyWorkspaceCredential(latestCred.id, env);
      res.json({ verification });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:provider/disconnect', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const provider = req.params.provider as string;

      await prisma.integration.upsert({
        where: { workspaceId_provider: { workspaceId, provider } },
        create: {
          workspaceId,
          provider,
          name: provider,
          status: IntegrationStatus.NOT_CONNECTED,
        },
        update: {
          status: IntegrationStatus.NOT_CONNECTED,
          credentialId: null,
          lastCheckedAt: new Date(),
        },
      });

      await recordAuditLog({
        workspaceId,
        userId: req.authUser!.id,
        action: 'integration.disconnect',
        resourceType: 'integration',
        details: { provider },
        ipAddress: req.ip,
      });

      res.json({ disconnected: true, provider });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

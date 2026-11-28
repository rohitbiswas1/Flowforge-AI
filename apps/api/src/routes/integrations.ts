import { Router, type Request, type Response, type NextFunction } from 'express';
import { IntegrationStatus, prisma, WorkspaceRole } from '@flowforge/database';
import { INTEGRATION_CATALOG } from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';

export function createIntegrationsRouter(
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
          select: { id: true, provider: true, name: true, lastVerifiedAt: true },
        }),
      ]);

      const recordMap = new Map(records.map((r) => [r.provider, r]));

      const integrations = INTEGRATION_CATALOG.map((item) => {
        const saved = recordMap.get(item.provider);
        const matchingCreds = credentials.filter((c) => c.provider === item.provider);

        let status: IntegrationStatus = IntegrationStatus.NOT_CONNECTED;
        if (item.comingSoon) {
          status = IntegrationStatus.COMING_SOON;
        } else if (saved) {
          status = saved.status;
        } else if (matchingCreds.length > 0) {
          status = IntegrationStatus.CONFIGURATION_REQUIRED;
        }

        return {
          ...item,
          status,
          credentialCount: matchingCreds.length,
          lastCheckedAt: saved?.lastCheckedAt ?? null,
        };
      });

      res.json({ integrations });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

import { Router, type Request, type Response, type NextFunction } from 'express';
import { encryptSecret, maskSecret, prisma, WorkspaceRole } from '@flowforge/database';
import { CreateCredentialSchema } from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';

export function createCredentialsRouter(
  encryptionKey: string,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const credentials = await prisma.credential.findMany({
        where: { workspaceId: req.workspace!.workspaceId },
        select: {
          id: true,
          name: true,
          provider: true,
          maskedPreview: true,
          lastVerifiedAt: true,
          createdAt: true,
          updatedAt: true,
          createdBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      });

      res.json({ credentials });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const data = CreateCredentialSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;

      const existing = await prisma.credential.findUnique({
        where: {
          workspaceId_name: {
            workspaceId,
            name: data.name,
          },
        },
      });
      if (existing) {
        throw new ApiError(409, 'CREDENTIAL_EXISTS', 'A credential with this name already exists.');
      }

      const encrypted = encryptSecret(data.secret, encryptionKey);
      const maskedPreview = maskSecret(data.secret);

      const credential = await prisma.credential.create({
        data: {
          workspaceId,
          createdById: req.authUser!.id,
          name: data.name,
          provider: data.provider,
          encryptedData: encrypted.encryptedData,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedPreview,
        },
        select: {
          id: true,
          name: true,
          provider: true,
          maskedPreview: true,
          lastVerifiedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      await recordAuditLog({
        workspaceId,
        userId: req.authUser!.id,
        action: 'credential.create',
        resourceType: 'credential',
        resourceId: credential.id,
        details: { provider: credential.provider, name: credential.name },
        ipAddress: req.ip,
      });

      res.status(201).json({ credential });
    } catch (err) {
      next(err);
    }
  });

  router.delete(
    '/:credentialId',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const existing = await prisma.credential.findFirst({
          where: {
            id: req.params.credentialId as string,
            workspaceId: req.workspace!.workspaceId,
          },
        });
        if (!existing) {
          throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found.');
        }

        await prisma.credential.delete({ where: { id: existing.id } });

        await recordAuditLog({
          workspaceId: req.workspace!.workspaceId,
          userId: req.authUser!.id,
          action: 'credential.delete',
          resourceType: 'credential',
          resourceId: existing.id,
          details: { provider: existing.provider, name: existing.name },
          ipAddress: req.ip,
        });

        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

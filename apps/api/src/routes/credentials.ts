import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  decryptSecret,
  encryptSecret,
  IntegrationStatus,
  maskSecret,
  prisma,
  WorkspaceRole,
} from '@flowforge/database';
import { CreateCredentialSchema, UpdateCredentialSchema } from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import { verifyWorkspaceCredential } from '../integrations/registry.js';
import { revokeGoogleToken, type OAuthTokenPayload } from '../integrations/oauth/google.js';
import {
  getCredentialUsageCounts,
  reconcileWorkspaceCredentialsAndAlerts,
} from '../services/credential-binding.js';

const CREDENTIAL_SAFE_SELECT = {
  id: true,
  name: true,
  provider: true,
  authType: true,
  maskedPreview: true,
  healthStatus: true,
  lastError: true,
  scopes: true,
  accountEmail: true,
  accountName: true,
  externalAccountId: true,
  tokenExpiresAt: true,
  lastVerifiedAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: { id: true, name: true, email: true } },
  _count: { select: { workflowNodes: true } },
} as const;

export function createCredentialsRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const [credentials, usageCounts] = await Promise.all([
        prisma.credential.findMany({
          where: { workspaceId },
          select: CREDENTIAL_SAFE_SELECT,
          orderBy: { createdAt: 'desc' },
        }),
        getCredentialUsageCounts(workspaceId),
      ]);

      res.json({
        credentials: credentials.map(({ _count, ...rest }) => ({
          ...rest,
          workflowsUsingCount: usageCounts.get(rest.id) ?? _count.workflowNodes,
        })),
      });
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

      const encrypted = encryptSecret(data.secret, env.ENCRYPTION_KEY);
      const maskedPreview = maskSecret(data.secret);

      const credential = await prisma.credential.create({
        data: {
          workspaceId,
          createdById: req.authUser!.id,
          name: data.name,
          provider: data.provider,
          authType: data.authType ?? 'api_key',
          scopes: data.scopes ?? [],
          encryptedData: encrypted.encryptedData,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedPreview,
          healthStatus: 'UNKNOWN',
        },
        select: CREDENTIAL_SAFE_SELECT,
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

      const { _count, ...rest } = credential;
      res.status(201).json({
        credential: { ...rest, workflowsUsingCount: _count.workflowNodes },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:credentialId', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const data = UpdateCredentialSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;
      const existing = await prisma.credential.findFirst({
        where: { id: req.params.credentialId as string, workspaceId },
      });
      if (!existing) {
        throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found.');
      }

      let encryptedUpdate:
        | { encryptedData: string; iv: string; authTag: string; maskedPreview: string }
        | undefined;
      if (data.secret) {
        const enc = encryptSecret(data.secret, env.ENCRYPTION_KEY);
        encryptedUpdate = {
          ...enc,
          maskedPreview: maskSecret(data.secret),
        };
      }

      const updated = await prisma.credential.update({
        where: { id: existing.id },
        data: {
          ...(data.name ? { name: data.name } : {}),
          ...(data.authType ? { authType: data.authType } : {}),
          ...(encryptedUpdate
            ? {
                ...encryptedUpdate,
                healthStatus: 'UNKNOWN',
                lastError: null,
              }
            : {}),
        },
        select: CREDENTIAL_SAFE_SELECT,
      });

      await recordAuditLog({
        workspaceId,
        userId: req.authUser!.id,
        action: 'credential.update',
        resourceType: 'credential',
        resourceId: updated.id,
        details: { provider: updated.provider, name: updated.name, secretUpdated: Boolean(data.secret) },
        ipAddress: req.ip,
      });

      const { _count, ...rest } = updated;
      res.json({ credential: { ...rest, workflowsUsingCount: _count.workflowNodes } });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:credentialId/verify',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const existing = await prisma.credential.findFirst({
          where: { id: req.params.credentialId as string, workspaceId },
        });
        if (!existing) {
          throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found.');
        }

        const verification = await verifyWorkspaceCredential(existing.id, env);
        if (verification.healthy) {
          await reconcileWorkspaceCredentialsAndAlerts(workspaceId, {
            onlyProvider: existing.provider,
            env,
          }).catch(() => {});
        }
        const [updated, usageCounts] = await Promise.all([
          prisma.credential.findUnique({
            where: { id: existing.id },
            select: CREDENTIAL_SAFE_SELECT,
          }),
          getCredentialUsageCounts(workspaceId),
        ]);

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'credential.verify',
          resourceType: 'credential',
          resourceId: existing.id,
          details: { provider: existing.provider, healthy: verification.healthy, healthStatus: verification.healthStatus },
          ipAddress: req.ip,
        });

        if (!updated) {
          throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found.');
        }
        const { _count, ...rest } = updated;
        res.json({
          verification,
          credential: {
            ...rest,
            workflowsUsingCount: usageCounts.get(rest.id) ?? _count.workflowNodes,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:credentialId/disconnect',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const existing = await prisma.credential.findFirst({
          where: { id: req.params.credentialId as string, workspaceId },
        });
        if (!existing) {
          throw new ApiError(404, 'CREDENTIAL_NOT_FOUND', 'Credential not found.');
        }

        if (existing.provider === 'google_sheets' || existing.provider === 'gmail') {
          try {
            const decrypted = decryptSecret(
              { encryptedData: existing.encryptedData, iv: existing.iv, authTag: existing.authTag },
              env.ENCRYPTION_KEY,
            );
            const parsed = JSON.parse(decrypted) as OAuthTokenPayload;
            if (parsed.refreshToken || parsed.accessToken) {
              await revokeGoogleToken(parsed.refreshToken || parsed.accessToken);
            }
          } catch {
            // ignore decryption/revocation errors on disconnect
          }
        }

        const updated = await prisma.credential.update({
          where: { id: existing.id },
          data: {
            healthStatus: 'REVOKED',
            lastError: 'Disconnected by user.',
          },
          select: CREDENTIAL_SAFE_SELECT,
        });

        await prisma.integration.updateMany({
          where: { workspaceId, provider: existing.provider, credentialId: existing.id },
          data: { status: IntegrationStatus.NOT_CONNECTED, credentialId: null },
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'credential.disconnect',
          resourceType: 'credential',
          resourceId: existing.id,
          details: { provider: existing.provider, name: existing.name },
          ipAddress: req.ip,
        });

        const { _count, ...rest } = updated;
        res.json({ credential: { ...rest, workflowsUsingCount: _count.workflowNodes } });
      } catch (err) {
        next(err);
      }
    },
  );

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

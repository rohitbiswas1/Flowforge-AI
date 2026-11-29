import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma, WorkspaceRole, type Prisma } from '@flowforge/database';
import { requireWorkspaceRole } from '../middleware/auth.js';

const NotificationPrefsSchema = z.object({
  failureNotificationsEnabled: z.boolean().optional(),
  telegramAlertCredentialId: z.string().uuid().nullable().optional(),
  telegramChatId: z.string().trim().max(80).nullable().optional(),
  privacyRequireAiConsent: z.boolean().optional(),
});

export function createNotificationsRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const [notifications, unreadCount] = await Promise.all([
        prisma.notification.findMany({
          where: { workspaceId },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.notification.count({
          where: { workspaceId, readAt: null },
        }),
      ]);
      res.json({ notifications, unreadCount });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:notificationId/read', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const notificationId = req.params.notificationId as string;
      await prisma.notification.updateMany({
        where: { id: notificationId, workspaceId },
        data: { readAt: new Date() },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/read-all', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      await prisma.notification.updateMany({
        where: { workspaceId, readAt: null },
        data: { readAt: new Date() },
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/preferences', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { settings: true },
      });
      const settings = (ws?.settings && typeof ws.settings === 'object'
        ? (ws.settings as Record<string, unknown>)
        : {});

      res.json({
        preferences: {
          failureNotificationsEnabled: settings.failureNotificationsEnabled !== false,
          telegramAlertCredentialId: (settings.telegramAlertCredentialId as string | null) ?? null,
          telegramChatId: (settings.telegramChatId as string | null) ?? null,
          privacyRequireAiConsent: settings.privacyRequireAiConsent !== false,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/preferences', requireWorkspaceRole(WorkspaceRole.ADMIN), async (req, res, next) => {
    try {
      const data = NotificationPrefsSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { settings: true },
      });
      const prev = (ws?.settings && typeof ws.settings === 'object'
        ? (ws.settings as Record<string, unknown>)
        : {});

      const nextSettings = {
        ...prev,
        ...(data.failureNotificationsEnabled !== undefined
          ? { failureNotificationsEnabled: data.failureNotificationsEnabled }
          : {}),
        ...(data.telegramAlertCredentialId !== undefined
          ? { telegramAlertCredentialId: data.telegramAlertCredentialId }
          : {}),
        ...(data.telegramChatId !== undefined
          ? { telegramChatId: data.telegramChatId }
          : {}),
        ...(data.privacyRequireAiConsent !== undefined
          ? { privacyRequireAiConsent: data.privacyRequireAiConsent }
          : {}),
      };

      await prisma.workspace.update({
        where: { id: workspaceId },
        data: { settings: nextSettings as Prisma.InputJsonValue },
      });

      res.json({ preferences: nextSettings });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

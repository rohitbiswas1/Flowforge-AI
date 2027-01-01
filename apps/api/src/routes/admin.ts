import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import type { AppEnv } from '../config/env.js';
import { createAdminAuthMiddleware } from '../middleware/admin-auth.js';
import {
  deleteAdminTestUser,
  deleteAllAdminTestUsers,
  exportAdminUsersCsv,
  getAdminStats,
  getAdminUserDetail,
  listAdminUsers,
} from '../services/admin-analytics.js';
import { recordAuditLog } from '../services/audit.js';

const UsersQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  provider: z.enum(['all', 'email', 'google', 'github']).default('all'),
  testFilter: z.enum(['all', 'hide_test', 'only_test']).default('all'),
  sort: z
    .enum(['signup', 'lastLogin', 'lastActive', 'workflows', 'cost', 'provider'])
    .default('signup'),
  order: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const ExportQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  provider: z.enum(['all', 'email', 'google', 'github']).default('all'),
  testFilter: z.enum(['all', 'hide_test', 'only_test']).default('all'),
  sort: z
    .enum(['signup', 'lastLogin', 'lastActive', 'workflows', 'cost', 'provider'])
    .default('signup'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

const BulkDeleteTestUsersSchema = z.object({
  ids: z.array(z.string().uuid()).max(500).optional(),
});

function getAdminActor(req: Request): string | undefined {
  const actor = req.headers['x-admin-actor'];
  if (typeof actor === 'string' && actor.trim().length > 0) {
    return actor.trim().slice(0, 254);
  }
  return undefined;
}

export function createAdminRouter(env: Pick<AppEnv, 'NODE_ENV' | 'ADMIN_API_SECRET'>) {
  const router = Router();

  const adminLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: env.NODE_ENV === 'test' ? 1000 : 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'ADMIN_RATE_LIMITED',
        message: 'Too many admin API requests. Please wait a moment.',
      },
    },
  });

  router.use(adminLimiter);
  router.use(createAdminAuthMiddleware(env.ADMIN_API_SECRET));

  router.get('/stats', async (req, res, next) => {
    try {
      const stats = await getAdminStats();
      await recordAuditLog({
        action: 'admin.stats.read',
        resourceType: 'admin_api',
        details: { actor: getAdminActor(req) },
        ipAddress: req.ip,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(stats);
    } catch (err) {
      next(err);
    }
  });

  router.get('/users', async (req, res, next) => {
    try {
      const query = UsersQuerySchema.parse(req.query);
      const result = await listAdminUsers(query);
      await recordAuditLog({
        action: 'admin.users.list',
        resourceType: 'admin_api',
        details: {
          actor: getAdminActor(req),
          hasSearch: Boolean(query.search),
          provider: query.provider,
          testFilter: query.testFilter,
          sort: query.sort,
          order: query.order,
          page: query.page,
          limit: query.limit,
        },
        ipAddress: req.ip,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/users/export.csv', async (req, res, next) => {
    try {
      const query = ExportQuerySchema.parse(req.query);
      const csv = await exportAdminUsersCsv(query);
      await recordAuditLog({
        action: 'admin.users.export_csv',
        resourceType: 'admin_api',
        details: {
          actor: getAdminActor(req),
          hasSearch: Boolean(query.search),
          provider: query.provider,
          testFilter: query.testFilter,
          sort: query.sort,
          order: query.order,
        },
        ipAddress: req.ip,
      });
      const dateStamp = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="flowforge-users-${dateStamp}.csv"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(csv);
    } catch (err) {
      next(err);
    }
  });

  router.post('/users/delete-test', async (req, res, next) => {
    try {
      const body = BulkDeleteTestUsersSchema.parse(req.body ?? {});
      const result = await deleteAllAdminTestUsers(body.ids);
      await recordAuditLog({
        action: 'admin.users.bulk_delete_test',
        resourceType: 'admin_api',
        details: {
          actor: getAdminActor(req),
          deletedCount: result.deletedCount,
        },
        ipAddress: req.ip,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, deletedCount: result.deletedCount });
    } catch (err) {
      next(err);
    }
  });

  router.get('/users/:userId', async (req, res, next) => {
    try {
      const userId = String(req.params.userId ?? '');
      const user = await getAdminUserDetail(userId);
      await recordAuditLog({
        action: 'admin.user.detail',
        resourceType: 'admin_api',
        resourceId: user.id,
        details: { actor: getAdminActor(req) },
        ipAddress: req.ip,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ user });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/users/:userId', async (req, res, next) => {
    try {
      const userId = String(req.params.userId ?? '');
      const deleted = await deleteAdminTestUser(userId);
      await recordAuditLog({
        action: 'admin.user.delete_test',
        resourceType: 'admin_api',
        resourceId: deleted.id,
        details: { actor: getAdminActor(req), deletedEmail: deleted.email },
        ipAddress: req.ip,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, deletedId: deleted.id });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

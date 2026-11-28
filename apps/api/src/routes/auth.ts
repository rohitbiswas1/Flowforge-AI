import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { LoginSchema, RegisterSchema } from '@flowforge/shared';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';

const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  timezone: z.string().min(1).max(64).optional(),
  uiPreferences: z.record(z.unknown()).optional(),
});

export function createAuthRouter(
  authSecret: string,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router();
  const secretKey = new TextEncoder().encode(authSecret);

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 1000 : 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many authentication attempts. Please try again later.',
      },
    },
  });

  router.post('/register', authLimiter, async (req, res, next) => {
    try {
      const data = RegisterSchema.parse(req.body);
      const existing = await prisma.user.findUnique({ where: { email: data.email } });
      if (existing) {
        throw new ApiError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
      }

      const passwordHash = await bcrypt.hash(data.password, 12);

      const result = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: data.email,
            name: data.name,
            passwordHash,
            timezone: data.timezone ?? 'UTC',
            uiPreferences: { theme: 'dark', sidebarCollapsed: false },
          },
          select: { id: true, email: true, name: true, timezone: true, uiPreferences: true },
        });

        const workspace = await tx.workspace.create({
          data: {
            name: `${data.name}'s Workspace`,
            slug: `personal-${user.id.slice(0, 8)}-${Date.now().toString(36)}`,
            isPersonal: true,
            members: {
              create: {
                userId: user.id,
                role: WorkspaceRole.OWNER,
              },
            },
          },
        });

        return { user, workspace };
      });

      await recordAuditLog({
        workspaceId: result.workspace.id,
        userId: result.user.id,
        action: 'auth.register',
        resourceType: 'user',
        resourceId: result.user.id,
        ipAddress: req.ip,
      });

      const token = await new SignJWT({ email: result.user.email })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(result.user.id)
        .setIssuedAt()
        .setExpirationTime('7d')
        .sign(secretKey);

      res.status(201).json({
        user: result.user,
        workspace: result.workspace,
        token,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const data = LoginSchema.parse(req.body);
      const user = await prisma.user.findUnique({ where: { email: data.email } });

      if (!user || !user.passwordHash) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const valid = await bcrypt.compare(data.password, user.passwordHash);
      if (!valid) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      await recordAuditLog({
        userId: user.id,
        action: 'auth.login',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress: req.ip,
      });

      const token = await new SignJWT({ email: user.email })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(user.id)
        .setIssuedAt()
        .setExpirationTime('7d')
        .sign(secretKey);

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          timezone: user.timezone,
          uiPreferences: user.uiPreferences,
        },
        token,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.authUser!.id },
        select: {
          id: true,
          email: true,
          name: true,
          image: true,
          timezone: true,
          uiPreferences: true,
          createdAt: true,
          workspaceMembers: {
            include: {
              workspace: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                  isPersonal: true,
                  createdAt: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      if (!user) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
      }

      res.json({
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
          timezone: user.timezone,
          uiPreferences: user.uiPreferences,
          createdAt: user.createdAt,
        },
        workspaces: user.workspaceMembers.map((m) => ({
          ...m.workspace,
          role: m.role,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/me', requireAuth, async (req, res, next) => {
    try {
      const data = UpdateProfileSchema.parse(req.body);
      const updated = await prisma.user.update({
        where: { id: req.authUser!.id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
          ...(data.uiPreferences !== undefined ? { uiPreferences: data.uiPreferences as object } : {}),
        },
        select: {
          id: true,
          email: true,
          name: true,
          timezone: true,
          uiPreferences: true,
        },
      });
      res.json({ user: updated });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

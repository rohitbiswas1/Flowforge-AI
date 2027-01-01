import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { isTestEmailAddress, LoginSchema, normalizeTimezone, RegisterSchema } from '@flowforge/shared';
import { getAppBaseUrl, type AppEnv } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import { recordUserActivityEvent } from '../services/user-activity.js';

const UpdateProfileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  timezone: z.string().min(1).max(64).optional(),
  uiPreferences: z.record(z.unknown()).optional(),
});

const ForgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(254).transform((e) => e.toLowerCase()),
});

const ResetPasswordSchema = z.object({
  email: z.string().trim().email().max(254).transform((e) => e.toLowerCase()),
  token: z.string().trim().min(16).max(256),
  password: RegisterSchema.shape.password,
});

function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function createAuthRouter(
  authSecret: string,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  env?: Pick<AppEnv, 'NODE_ENV' | 'APP_URL' | 'NEXT_PUBLIC_APP_URL' | 'AUTH_URL' | 'CORS_ORIGIN' | 'RESEND_API_KEY' | 'EMAIL_FROM'>,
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
            timezone: normalizeTimezone(data.timezone, 'UTC'),
            uiPreferences: { theme: 'dark', sidebarCollapsed: false },
            isTestAccount: isTestEmailAddress(data.email),
            ...(data.attribution?.source ? { signupSource: data.attribution.source } : {}),
            ...(data.attribution?.referrer ? { signupReferrer: data.attribution.referrer } : {}),
            ...(data.attribution?.utmSource ? { signupUtmSource: data.attribution.utmSource } : {}),
            ...(data.attribution?.utmMedium ? { signupUtmMedium: data.attribution.utmMedium } : {}),
            ...(data.attribution?.utmCampaign ? { signupUtmCampaign: data.attribution.utmCampaign } : {}),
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
      const user = await prisma.user.findUnique({
        where: { email: data.email },
        include: {
          accounts: { select: { provider: true } },
        },
      });

      if (!user) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      if (!user.passwordHash) {
        const providers = user.accounts.map((a) => a.provider);
        if (providers.includes('google')) {
          throw new ApiError(
            401,
            'OAUTH_ACCOUNT_ONLY',
            'This account uses Google sign-in. Click Google to sign in, or use Forgot password to set a password.',
          );
        }
        if (providers.includes('github')) {
          throw new ApiError(
            401,
            'OAUTH_ACCOUNT_ONLY',
            'This account uses GitHub sign-in. Click GitHub to sign in, or use Forgot password to set a password.',
          );
        }
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const valid = await bcrypt.compare(data.password, user.passwordHash);
      if (!valid) {
        throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const now = new Date();
      const trackedUser = await prisma.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: now,
          lastActiveAt: now,
          loginCount: { increment: 1 },
          lastLoginProvider: 'email',
        },
        select: {
          id: true,
          email: true,
          name: true,
          timezone: true,
          uiPreferences: true,
          lastLoginAt: true,
          lastActiveAt: true,
          loginCount: true,
          lastLoginProvider: true,
        },
      });

      await Promise.all([
        recordAuditLog({
          userId: user.id,
          action: 'auth.login',
          resourceType: 'user',
          resourceId: user.id,
          details: { provider: 'email' },
          ipAddress: req.ip,
        }),
        recordUserActivityEvent({
          userId: user.id,
          eventType: 'login',
          provider: 'email',
          req,
          authSecret,
          fallbackTimezone: user.timezone,
        }),
      ]);

      const token = await new SignJWT({ email: user.email })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(user.id)
        .setIssuedAt()
        .setExpirationTime('7d')
        .sign(secretKey);

      res.json({
        user: trackedUser,
        token,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/forgot-password', authLimiter, async (req, res, next) => {
    try {
      const data = ForgotPasswordSchema.parse(req.body);
      const user = await prisma.user.findUnique({
        where: { email: data.email },
        select: { id: true, email: true, name: true },
      });

      const appBaseUrl = env
        ? getAppBaseUrl(env)
        : (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || process.env.AUTH_URL || 'http://localhost:3002').replace(/\/+$/, '');
      const resendKey = env?.RESEND_API_KEY?.trim() || process.env.RESEND_API_KEY?.trim() || '';
      const fromEmail = env?.EMAIL_FROM?.trim() || process.env.EMAIL_FROM?.trim() || 'FlowForge AI <onboarding@resend.dev>';
      const isProd = (env?.NODE_ENV ?? process.env.NODE_ENV) === 'production';

      if (!user) {
        res.json({
          ok: true,
          emailConfigured: Boolean(resendKey),
          message:
            'If an account exists for that email, a password reset link has been prepared.',
        });
        return;
      }

      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = hashResetToken(rawToken);
      const identifier = `password-reset:${user.id}`;
      const expires = new Date(Date.now() + 30 * 60 * 1000);

      await prisma.verificationToken.deleteMany({ where: { identifier } });
      await prisma.verificationToken.create({
        data: { identifier, token: tokenHash, expires },
      });

      const resetUrl = `${appBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(user.email)}`;

      if (resendKey) {
        const emailRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [user.email],
            subject: 'Reset your FlowForge AI password',
            html: `<p>Hi ${user.name ?? 'there'},</p><p>Click the link below to reset your FlowForge AI password. This link expires in 30 minutes.</p><p><a href="${resetUrl}">${resetUrl}</a></p><p>If you didn't request this, you can safely ignore this email.</p>`,
          }),
          signal: AbortSignal.timeout(10000),
        });
        if (!emailRes.ok) {
          throw new ApiError(502, 'EMAIL_DELIVERY_FAILED', 'Unable to send reset email right now. Please try again later.');
        }
      }

      await recordAuditLog({
        userId: user.id,
        action: 'auth.forgot_password',
        resourceType: 'user',
        resourceId: user.id,
        details: { deliveredByEmail: Boolean(resendKey) },
        ipAddress: req.ip,
      });

      res.json({
        ok: true,
        emailConfigured: Boolean(resendKey),
        message: resendKey
          ? 'If an account exists for that email, a password reset link has been sent.'
          : isProd
            ? 'Email delivery is not configured on this server yet (RESEND_API_KEY missing). Contact your administrator or sign in with Google/GitHub.'
            : 'Development reset link generated below.',
        ...(!resendKey && !isProd ? { devResetUrl: resetUrl } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/reset-password', authLimiter, async (req, res, next) => {
    try {
      const data = ResetPasswordSchema.parse(req.body);
      const user = await prisma.user.findUnique({
        where: { email: data.email },
        select: { id: true, email: true },
      });
      if (!user) {
        throw new ApiError(400, 'INVALID_RESET_TOKEN', 'Reset link is invalid or has expired.');
      }

      const identifier = `password-reset:${user.id}`;
      const tokenHash = hashResetToken(data.token);
      const record = await prisma.verificationToken.findFirst({
        where: {
          identifier,
          token: tokenHash,
          expires: { gt: new Date() },
        },
      });
      if (!record) {
        throw new ApiError(400, 'INVALID_RESET_TOKEN', 'Reset link is invalid or has expired.');
      }

      const passwordHash = await bcrypt.hash(data.password, 12);
      await prisma.$transaction([
        prisma.user.update({
          where: { id: user.id },
          data: { passwordHash },
        }),
        prisma.verificationToken.deleteMany({ where: { identifier } }),
      ]);

      await recordAuditLog({
        userId: user.id,
        action: 'auth.reset_password',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress: req.ip,
      });

      res.json({ ok: true, message: 'Password updated successfully. You can now sign in.' });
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
          timezone: normalizeTimezone(user.timezone, 'UTC'),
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
          ...(data.timezone !== undefined
            ? { timezone: normalizeTimezone(data.timezone, 'UTC') }
            : {}),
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

  router.delete('/me', requireAuth, async (req, res, next) => {
    try {
      const body = z
        .object({
          confirmation: z.literal('DELETE'),
          password: z.string().optional(),
        })
        .parse(req.body ?? {});

      const user = await prisma.user.findUnique({
        where: { id: req.authUser!.id },
        include: {
          workspaceMembers: {
            include: {
              workspace: {
                include: { _count: { select: { members: true } } },
              },
            },
          },
        },
      });
      if (!user) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Account not found.');
      }

      if (user.passwordHash) {
        if (!body.password) {
          throw new ApiError(400, 'PASSWORD_REQUIRED', 'Enter your password to confirm account deletion.');
        }
        const ok = await bcrypt.compare(body.password, user.passwordHash);
        if (!ok) {
          throw new ApiError(401, 'INVALID_PASSWORD', 'Password confirmation is incorrect.');
        }
      }

      await prisma.$transaction(async (tx) => {
        for (const membership of user.workspaceMembers) {
          const ws = membership.workspace;
          if (ws.isPersonal || (membership.role === WorkspaceRole.OWNER && ws._count.members === 1)) {
            await tx.workspace.delete({ where: { id: ws.id } });
          }
        }
        await tx.user.delete({ where: { id: user.id } });
      });

      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  return router;
}

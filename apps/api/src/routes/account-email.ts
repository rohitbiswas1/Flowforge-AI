import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { decryptSecret, prisma } from '@flowforge/database';
import type { AppEnv } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import { createOAuthStateRecord } from '../integrations/oauth/google.js';

const InitiateEmailChangeSchema = z.object({
  newEmail: z.string().trim().email('Valid email address is required').max(254).transform((e) => e.toLowerCase()),
  currentPassword: z.string().min(1).max(256).optional(),
  reauthConfirmed: z.boolean().optional(),
  linkGoogle: z.boolean().default(false),
});

const VerifyCodeSchema = z.object({
  requestId: z.string().uuid(),
  code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
});

const ConfirmEmailChangeSchema = z.object({
  requestId: z.string().uuid(),
  explicitConfirm: z.literal(true),
});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createAccountEmailRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router();
  router.use(requireAuth);

  const emailChangeLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: env.NODE_ENV === 'test' ? 500 : 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many email change attempts. Please wait before trying again.',
      },
    },
  });

  router.get('/email-change/status', async (req, res, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.authUser!.id },
        select: {
          id: true,
          email: true,
          passwordHash: true,
          accounts: {
            select: { id: true, provider: true, providerAccountId: true },
          },
          emailChangeRequests: {
            where: { consumedAt: null, expiresAt: { gt: new Date() } },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              newEmail: true,
              emailVerifiedAt: true,
              linkGoogle: true,
              googleAccountId: true,
              googleEmail: true,
              expiresAt: true,
            },
          },
        },
      });
      if (!user) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
      }

      res.json({
        currentEmail: user.email,
        hasPassword: Boolean(user.passwordHash),
        linkedAccounts: user.accounts,
        googleOAuthConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
        pendingRequest: user.emailChangeRequests[0] ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/email-change/initiate', emailChangeLimiter, async (req, res, next) => {
    try {
      const data = InitiateEmailChangeSchema.parse(req.body);
      const user = await prisma.user.findUnique({
        where: { id: req.authUser!.id },
        select: { id: true, email: true, passwordHash: true },
      });
      if (!user) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
      }

      // 1. Reauthentication check
      if (user.passwordHash) {
        if (!data.currentPassword) {
          throw new ApiError(401, 'REAUTH_REQUIRED', 'Please enter your current password to continue.');
        }
        const valid = await bcrypt.compare(data.currentPassword, user.passwordHash);
        if (!valid) {
          throw new ApiError(401, 'REAUTH_FAILED', 'Current password is incorrect.');
        }
      } else if (!data.reauthConfirmed) {
        throw new ApiError(400, 'REAUTH_REQUIRED', 'Please confirm reauthentication to change your email.');
      }

      // 2. Prevent same-email or duplicate-account collision
      if (data.newEmail === user.email.toLowerCase()) {
        throw new ApiError(400, 'SAME_EMAIL', 'New email must be different from your current email.');
      }

      const existingOwner = await prisma.user.findUnique({
        where: { email: data.newEmail },
        select: { id: true },
      });
      if (existingOwner && existingOwner.id !== user.id) {
        throw new ApiError(409, 'EMAIL_IN_USE', 'This email address is already associated with another account.');
      }

      // 3. Invalidate prior unconsumed requests and create a fresh one
      const code = String(crypto.randomInt(100000, 999999));
      const confirmToken = crypto.randomBytes(24).toString('base64url');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

      const created = await prisma.$transaction(async (tx) => {
        await tx.emailChangeRequest.updateMany({
          where: { userId: user.id, consumedAt: null },
          data: { consumedAt: now },
        });
        return tx.emailChangeRequest.create({
          data: {
            userId: user.id,
            currentEmail: user.email,
            newEmail: data.newEmail,
            verificationCodeHash: sha256Hex(code),
            confirmTokenHash: sha256Hex(confirmToken),
            reauthenticatedAt: now,
            linkGoogle: data.linkGoogle,
            expiresAt,
          },
          select: {
            id: true,
            newEmail: true,
            linkGoogle: true,
            expiresAt: true,
          },
        });
      });

      await recordAuditLog({
        userId: user.id,
        action: 'account.email_change.initiated',
        resourceType: 'user',
        resourceId: user.id,
        details: { newEmail: data.newEmail, linkGoogle: data.linkGoogle },
        ipAddress: req.ip,
      });

      res.status(201).json({
        request: created,
        googleOAuthConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
        ...(env.NODE_ENV !== 'production' ? { devVerificationCode: code } : {}),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/email-change/verify-code', emailChangeLimiter, async (req, res, next) => {
    try {
      const data = VerifyCodeSchema.parse(req.body);
      const record = await prisma.emailChangeRequest.findFirst({
        where: { id: data.requestId, userId: req.authUser!.id },
      });
      if (!record) {
        throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Email change request not found.');
      }
      if (record.consumedAt) {
        throw new ApiError(400, 'REQUEST_CONSUMED', 'This email change request has already been used.');
      }
      if (record.expiresAt.getTime() < Date.now()) {
        throw new ApiError(400, 'REQUEST_EXPIRED', 'Verification code has expired. Please start again.');
      }

      const providedHash = sha256Hex(data.code);
      if (!timingSafeHexEqual(providedHash, record.verificationCodeHash)) {
        throw new ApiError(400, 'INVALID_VERIFICATION_CODE', 'Invalid verification code.');
      }

      const updated = await prisma.emailChangeRequest.update({
        where: { id: record.id },
        data: { emailVerifiedAt: new Date() },
        select: {
          id: true,
          newEmail: true,
          emailVerifiedAt: true,
          linkGoogle: true,
          googleAccountId: true,
          googleEmail: true,
          expiresAt: true,
        },
      });

      res.json({ verified: true, request: updated });
    } catch (err) {
      next(err);
    }
  });

  router.get('/email-change/:requestId/google/start', async (req, res, next) => {
    try {
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
        throw new ApiError(
          400,
          'GOOGLE_OAUTH_NOT_CONFIGURED',
          'Google OAuth is not configured on this server. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env.',
        );
      }

      const record = await prisma.emailChangeRequest.findFirst({
        where: {
          id: req.params.requestId as string,
          userId: req.authUser!.id,
          consumedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!record) {
        throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Active email change request not found.');
      }

      const { state, codeChallenge } = await createOAuthStateRecord({
        provider: 'google_account_link',
        workspaceId: req.authUser!.id,
        userId: req.authUser!.id,
        scopes: ['openid', 'email', 'profile'],
        redirectTo: record.id,
      });

      const redirectUri = `${env.API_URL}/api/v1/oauth/google-link/callback`;
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
      url.searchParams.set('redirect_uri', redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid email profile');
      url.searchParams.set('access_type', 'offline');
      url.searchParams.set('prompt', 'select_account consent');
      url.searchParams.set('login_hint', record.newEmail);
      url.searchParams.set('state', state);
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');

      res.json({ authorizeUrl: url.toString(), state });
    } catch (err) {
      next(err);
    }
  });

  router.post('/email-change/confirm', async (req, res, next) => {
    try {
      const data = ConfirmEmailChangeSchema.parse(req.body);
      const userId = req.authUser!.id;

      const record = await prisma.emailChangeRequest.findFirst({
        where: { id: data.requestId, userId },
      });
      if (!record) {
        throw new ApiError(404, 'REQUEST_NOT_FOUND', 'Email change request not found.');
      }
      if (record.consumedAt) {
        throw new ApiError(400, 'REQUEST_CONSUMED', 'This email change request has already been completed.');
      }
      if (record.expiresAt.getTime() < Date.now()) {
        throw new ApiError(400, 'REQUEST_EXPIRED', 'This email change request has expired.');
      }
      if (!record.emailVerifiedAt) {
        throw new ApiError(400, 'EMAIL_NOT_VERIFIED', 'Please verify the new email address before confirming.');
      }
      if (record.linkGoogle && !record.googleAccountId) {
        throw new ApiError(
          400,
          'GOOGLE_NOT_VERIFIED',
          'Please complete Google verification for your new email before confirming.',
        );
      }

      // Re-check uniqueness right before committing
      const existingOwner = await prisma.user.findUnique({
        where: { email: record.newEmail },
        select: { id: true },
      });
      if (existingOwner && existingOwner.id !== userId) {
        throw new ApiError(409, 'EMAIL_IN_USE', 'This email address is already associated with another account.');
      }

      if (record.googleAccountId) {
        const existingAccount = await prisma.account.findUnique({
          where: {
            provider_providerAccountId: {
              provider: 'google',
              providerAccountId: record.googleAccountId,
            },
          },
          select: { userId: true },
        });
        if (existingAccount && existingAccount.userId !== userId) {
          throw new ApiError(
            409,
            'GOOGLE_ACCOUNT_ALREADY_LINKED',
            'This Google account is already linked to a different FlowForge user.',
          );
        }
      }

      const updatedUser = await prisma.$transaction(async (tx) => {
        const consumed = await tx.emailChangeRequest.updateMany({
          where: { id: record.id, consumedAt: null },
          data: { consumedAt: new Date() },
        });
        if (consumed.count !== 1) {
          throw new ApiError(409, 'REQUEST_CONSUMED', 'Email change request was already processed.');
        }

        // Preserve original User.id and all workspaces, credentials, workflows, and executions
        const user = await tx.user.update({
          where: { id: userId },
          data: {
            email: record.newEmail,
            emailVerified: new Date(),
          },
          select: { id: true, email: true, name: true, timezone: true },
        });

        if (record.googleAccountId) {
          const accessToken =
            record.googleAccessTokenEnc && record.googleAccessTokenIv && record.googleAccessTokenTag
              ? decryptSecret(
                  {
                    encryptedData: record.googleAccessTokenEnc,
                    iv: record.googleAccessTokenIv,
                    authTag: record.googleAccessTokenTag,
                  },
                  env.ENCRYPTION_KEY,
                )
              : null;
          const refreshToken =
            record.googleRefreshTokenEnc && record.googleRefreshTokenIv && record.googleRefreshTokenTag
              ? decryptSecret(
                  {
                    encryptedData: record.googleRefreshTokenEnc,
                    iv: record.googleRefreshTokenIv,
                    authTag: record.googleRefreshTokenTag,
                  },
                  env.ENCRYPTION_KEY,
                )
              : null;

          await tx.account.upsert({
            where: {
              provider_providerAccountId: {
                provider: 'google',
                providerAccountId: record.googleAccountId,
              },
            },
            create: {
              userId,
              type: 'oauth',
              provider: 'google',
              providerAccountId: record.googleAccountId,
              access_token: accessToken,
              refresh_token: refreshToken,
              scope: 'openid email profile',
              token_type: 'Bearer',
            },
            update: {
              access_token: accessToken ?? undefined,
              refresh_token: refreshToken ?? undefined,
            },
          });
        }

        return user;
      });

      await recordAuditLog({
        userId,
        action: 'account.email_change.confirmed',
        resourceType: 'user',
        resourceId: userId,
        details: {
          previousEmail: record.currentEmail,
          newEmail: record.newEmail,
          googleLinked: Boolean(record.googleAccountId),
        },
        ipAddress: req.ip,
      });

      res.json({
        updated: true,
        user: updatedUser,
        googleLinked: Boolean(record.googleAccountId),
      });
    } catch (err) {
      next(err);
    }
  });

  router.delete('/email-change/:requestId', async (req, res, next) => {
    try {
      await prisma.emailChangeRequest.updateMany({
        where: { id: req.params.requestId as string, userId: req.authUser!.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.delete('/accounts/google', async (req, res, next) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.authUser!.id },
        select: { id: true, passwordHash: true },
      });
      if (!user) throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
      if (!user.passwordHash) {
        throw new ApiError(
          400,
          'PASSWORD_REQUIRED_TO_UNLINK',
          'Cannot unlink Google when no password is set on your account.',
        );
      }

      await prisma.account.deleteMany({
        where: { userId: user.id, provider: 'google' },
      });

      await recordAuditLog({
        userId: user.id,
        action: 'account.google.unlinked',
        resourceType: 'user',
        resourceId: user.id,
        ipAddress: req.ip,
      });

      res.json({ unlinked: true });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

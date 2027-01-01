import crypto from 'node:crypto';
import type { Request } from 'express';
import { prisma } from '@flowforge/database';
import {
  parsePrimaryLanguage,
  parseUserAgentMetadata,
  truncateIpAddress,
} from '@flowforge/shared';

export const ACTIVITY_THROTTLE_MS = 15 * 60 * 1000;
const RETENTION_DAYS = 90;
const lastMemoryTouchByUser = new Map<string, number>();

export function clearActivityThrottleForTest(): void {
  lastMemoryTouchByUser.clear();
}

export function hashIpAddress(rawIp: string | null | undefined, secret: string): string | null {
  if (!rawIp) return null;
  let ip = rawIp.split(',')[0]?.trim() ?? '';
  if (!ip) return null;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  return crypto.createHmac('sha256', secret).update(ip, 'utf8').digest('hex').slice(0, 16);
}

function readHeaderString(req: Request, name: string): string | null {
  const val = req.headers[name];
  if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  if (Array.isArray(val) && val[0]?.trim()) return val[0].trim();
  return null;
}

function decodeGeoHeader(raw: string | null): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw).trim().slice(0, 80) || null;
  } catch {
    return raw.trim().slice(0, 80) || null;
  }
}

export function extractRequestDeviceContext(req: Request, authSecret: string) {
  const userAgent =
    readHeaderString(req, 'x-client-user-agent') ?? readHeaderString(req, 'user-agent');
  const parsedUa = parseUserAgentMetadata(userAgent);
  const rawIp =
    readHeaderString(req, 'x-client-ip') ??
    readHeaderString(req, 'x-forwarded-for') ??
    req.ip ??
    null;
  const language = parsePrimaryLanguage(
    readHeaderString(req, 'x-client-language') ?? readHeaderString(req, 'accept-language'),
  );
  const city = decodeGeoHeader(
    readHeaderString(req, 'x-client-city') ??
      readHeaderString(req, 'x-vercel-ip-city') ??
      readHeaderString(req, 'cf-ipcity'),
  );
  const country = decodeGeoHeader(
    readHeaderString(req, 'x-client-country') ??
      readHeaderString(req, 'x-vercel-ip-country') ??
      readHeaderString(req, 'cf-ipcountry'),
  );
  const timezone = readHeaderString(req, 'x-client-tz')?.slice(0, 64) ?? null;

  return {
    deviceType: parsedUa.deviceType,
    os: parsedUa.os,
    browser: parsedUa.browser,
    ipHash: hashIpAddress(rawIp, authSecret),
    ipPrefix: truncateIpAddress(rawIp),
    city,
    country,
    language,
    timezone,
  };
}

export async function recordUserActivityEvent(params: {
  userId: string;
  eventType: 'login' | 'session_active';
  provider?: string | null;
  req: Request;
  authSecret: string;
  fallbackTimezone?: string;
}): Promise<void> {
  try {
    const ctx = extractRequestDeviceContext(params.req, params.authSecret);
    await prisma.userActivityEvent.create({
      data: {
        userId: params.userId,
        eventType: params.eventType,
        provider: params.provider ?? null,
        deviceType: ctx.deviceType,
        os: ctx.os,
        browser: ctx.browser,
        ipHash: ctx.ipHash,
        ipPrefix: ctx.ipPrefix,
        city: ctx.city,
        country: ctx.country,
        timezone: ctx.timezone ?? params.fallbackTimezone ?? null,
        language: ctx.language,
      },
    });

    // Opportunistically prune events older than retention window
    const retentionCutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await prisma.userActivityEvent
      .deleteMany({
        where: { userId: params.userId, createdAt: { lt: retentionCutoff } },
      })
      .catch(() => {});
  } catch (err) {
    console.error('[flowforge-api] failed to record user activity event:', err);
  }
}

export async function touchUserSessionActivity(params: {
  user: {
    id: string;
    timezone: string;
    lastLoginAt: Date | null;
    lastActiveAt: Date | null;
    loginCount: number;
    lastLoginProvider: string | null;
  };
  req: Request;
  authSecret: string;
}): Promise<void> {
  const { user } = params;
  const nowMs = Date.now();
  const memLast = lastMemoryTouchByUser.get(user.id) ?? 0;
  if (
    user.lastLoginAt &&
    user.lastActiveAt &&
    nowMs - memLast < ACTIVITY_THROTTLE_MS &&
    nowMs - user.lastActiveAt.getTime() < ACTIVITY_THROTTLE_MS
  ) {
    return;
  }

  lastMemoryTouchByUser.set(user.id, nowMs);
  const now = new Date(nowMs);
  const cutoff = new Date(nowMs - ACTIVITY_THROTTLE_MS);

  try {
    let derivedProvider = user.lastLoginProvider;
    if (!user.lastLoginAt && !derivedProvider) {
      const account = await prisma.account.findFirst({
        where: { userId: user.id },
        select: { provider: true },
        orderBy: { id: 'asc' },
      });
      derivedProvider = account?.provider ?? 'email';
    }

    const updated = await prisma.user.updateMany({
      where: {
        id: user.id,
        OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: cutoff } }, { lastLoginAt: null }],
      },
      data: {
        lastActiveAt: now,
        ...(!user.lastLoginAt
          ? {
              lastLoginAt: now,
              loginCount: Math.max(user.loginCount, 1),
              lastLoginProvider: derivedProvider ?? 'email',
            }
          : {}),
      },
    });

    if (updated.count === 1) {
      await recordUserActivityEvent({
        userId: user.id,
        eventType: 'session_active',
        provider: derivedProvider ?? user.lastLoginProvider,
        req: params.req,
        authSecret: params.authSecret,
        fallbackTimezone: user.timezone,
      });
    }
  } catch (err) {
    console.error('[flowforge-api] failed to touch session activity:', err);
  }
}

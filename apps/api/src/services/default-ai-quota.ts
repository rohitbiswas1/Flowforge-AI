import { decryptSecret, prisma } from '@flowforge/database';
import type { AppEnv } from '../config/env.js';
import { ApiError } from '../middleware/error.js';

export const DAILY_DEFAULT_GENERATION_LIMIT = 20;
export const DAILY_DEFAULT_NODE_RUN_LIMIT = 50;
export const DEFAULT_KEY_PER_MINUTE_LIMIT = 10;
export const GEMINI_KEY_HELP_URL = 'https://aistudio.google.com/apikey';
export const DAILY_LIMIT_MESSAGE =
  'Daily free AI limit reached. Add your own free Gemini key in Credentials for unlimited use';

const minuteWindowByUser = new Map<string, number[]>();

export function resetDefaultAiRateLimitForUser(userId: string): void {
  minuteWindowByUser.delete(userId);
}

export function getTodayUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export interface ResolvedGeminiCredential {
  apiKey: string;
  source: 'user' | 'default_server';
  credentialId?: string;
}

/**
 * Resolves a Gemini API key for the workspace:
 * 1) Explicit or workspace-owned Gemini credential (unlimited, no default quota)
 * 2) Server-wide GEMINI_DEFAULT_API_KEY (subject to per-user daily/per-minute quotas)
 */
export async function resolveGeminiCredentialForUser(params: {
  workspaceId: string;
  credentialId?: string;
  env: Pick<AppEnv, 'ENCRYPTION_KEY' | 'GEMINI_DEFAULT_API_KEY'>;
}): Promise<ResolvedGeminiCredential> {
  if (params.credentialId) {
    const cred = await prisma.credential.findFirst({
      where: { id: params.credentialId, workspaceId: params.workspaceId, provider: 'gemini' },
    });
    if (!cred) {
      throw new ApiError(
        403,
        'INVALID_CREDENTIAL_REFERENCE',
        'Gemini credential not found in this workspace.',
      );
    }
    const apiKey = decryptSecret(
      { encryptedData: cred.encryptedData, iv: cred.iv, authTag: cred.authTag },
      params.env.ENCRYPTION_KEY,
    );
    return { apiKey, source: 'user', credentialId: cred.id };
  }

  const wsCred = await prisma.credential.findFirst({
    where: { workspaceId: params.workspaceId, provider: 'gemini', healthStatus: 'HEALTHY' },
    orderBy: { createdAt: 'desc' },
  });
  if (wsCred) {
    const apiKey = decryptSecret(
      { encryptedData: wsCred.encryptedData, iv: wsCred.iv, authTag: wsCred.authTag },
      params.env.ENCRYPTION_KEY,
    );
    return { apiKey, source: 'user', credentialId: wsCred.id };
  }

  const defaultKey = params.env.GEMINI_DEFAULT_API_KEY?.trim();
  if (defaultKey && defaultKey.length > 0) {
    return { apiKey: defaultKey, source: 'default_server' };
  }

  throw new ApiError(
    400,
    'GEMINI_NOT_CONFIGURED',
    'Gemini API key is not configured. Add a Gemini credential in Credentials or set GEMINI_DEFAULT_API_KEY on the server.',
    { helpUrl: GEMINI_KEY_HELP_URL, upgradePath: '/credentials?provider=gemini' },
  );
}

/**
 * Enforces per-minute rate limiting and atomic per-user daily quotas when using GEMINI_DEFAULT_API_KEY.
 */
export async function consumeDefaultAiQuota(params: {
  userId: string;
  kind: 'generation' | 'node_run';
  enforceMinuteLimit?: boolean;
}): Promise<{ used: number; limit: number; usageDate: string }> {
  if (params.enforceMinuteLimit !== false) {
    const nowMs = Date.now();
    const recent = (minuteWindowByUser.get(params.userId) ?? []).filter((ts) => nowMs - ts < 60_000);
    if (recent.length >= DEFAULT_KEY_PER_MINUTE_LIMIT) {
      throw new ApiError(
        429,
        'DEFAULT_AI_RATE_LIMITED',
        'Too many free AI requests in a short period. Please wait a minute or add your own Gemini key in Credentials for unlimited use.',
        { helpUrl: GEMINI_KEY_HELP_URL, upgradePath: '/credentials?provider=gemini' },
      );
    }
    recent.push(nowMs);
    minuteWindowByUser.set(params.userId, recent);
  }

  const usageDate = getTodayUtcDateKey();
  const limit =
    params.kind === 'generation' ? DAILY_DEFAULT_GENERATION_LIMIT : DAILY_DEFAULT_NODE_RUN_LIMIT;

  const updatedCount = await prisma.$transaction(async (tx) => {
    await tx.dailyAiUsage.upsert({
      where: { userId_usageDate: { userId: params.userId, usageDate } },
      create: { userId: params.userId, usageDate, generationCount: 0, nodeRunCount: 0 },
      update: {},
    });

    const whereClause =
      params.kind === 'generation'
        ? { userId: params.userId, usageDate, generationCount: { lt: limit } }
        : { userId: params.userId, usageDate, nodeRunCount: { lt: limit } };

    const updateData =
      params.kind === 'generation'
        ? { generationCount: { increment: 1 } }
        : { nodeRunCount: { increment: 1 } };

    const res = await tx.dailyAiUsage.updateMany({
      where: whereClause,
      data: updateData,
    });

    if (res.count !== 1) {
      return null;
    }

    const row = await tx.dailyAiUsage.findUnique({
      where: { userId_usageDate: { userId: params.userId, usageDate } },
      select: { generationCount: true, nodeRunCount: true },
    });
    return params.kind === 'generation' ? (row?.generationCount ?? limit) : (row?.nodeRunCount ?? limit);
  });

  if (updatedCount === null) {
    throw new ApiError(429, 'DAILY_FREE_AI_LIMIT_REACHED', DAILY_LIMIT_MESSAGE, {
      helpUrl: GEMINI_KEY_HELP_URL,
      upgradePath: '/credentials?provider=gemini',
      limit,
      used: limit,
    });
  }

  return { used: updatedCount, limit, usageDate };
}

export async function refundDefaultAiQuota(params: {
  userId: string;
  kind: 'generation' | 'node_run';
}): Promise<void> {
  const usageDate = getTodayUtcDateKey();
  if (params.kind === 'generation') {
    await prisma.dailyAiUsage.updateMany({
      where: { userId: params.userId, usageDate, generationCount: { gt: 0 } },
      data: { generationCount: { decrement: 1 } },
    });
  } else {
    await prisma.dailyAiUsage.updateMany({
      where: { userId: params.userId, usageDate, nodeRunCount: { gt: 0 } },
      data: { nodeRunCount: { decrement: 1 } },
    });
  }
}

export async function getDailyAiUsage(userId: string): Promise<{
  usageDate: string;
  generationUsed: number;
  generationLimit: number;
  nodeRunUsed: number;
  nodeRunLimit: number;
}> {
  const usageDate = getTodayUtcDateKey();
  const row = await prisma.dailyAiUsage.findUnique({
    where: { userId_usageDate: { userId, usageDate } },
    select: { generationCount: true, nodeRunCount: true },
  });
  return {
    usageDate,
    generationUsed: row?.generationCount ?? 0,
    generationLimit: DAILY_DEFAULT_GENERATION_LIMIT,
    nodeRunUsed: row?.nodeRunCount ?? 0,
    nodeRunLimit: DAILY_DEFAULT_NODE_RUN_LIMIT,
  };
}

import { Prisma, prisma } from '@flowforge/database';
import { isTestEmailAddress } from '@flowforge/shared';
import { ApiError } from '../middleware/error.js';
import { redactSecrets } from '../engine/redact.js';
import {
  DAILY_DEFAULT_GENERATION_LIMIT,
  DAILY_DEFAULT_NODE_RUN_LIMIT,
  getTodayUtcDateKey,
} from './default-ai-quota.js';

export const AI_PRICING_NOTE =
  'Estimated using blended Gemini Flash pricing ($0.10/1M input, $0.40/1M output tokens). Actual billing depends on your Google AI tier.';

export interface AdminUserSummary {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  provider: string;
  providers: string[];
  emailVerified: string | null;
  signupDate: string;
  signupSource: string | null;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  loginCount: number;
  timezone: string;
  lastDeviceSummary: string | null;
  lastCountry: string | null;
  workspaceCount: number;
  workflowCount: number;
  executionCount: number;
  aiTokensUsed: number;
  estimatedAiCostUsd: number;
  plan: string;
  planStatus: string;
  isTestAccount: boolean;
}

export interface AdminStatsResponse {
  generatedAt: string;
  totalUsers: number;
  testUsersCount: number;
  signupsToday: number;
  signups7d: number;
  signups30d: number;
  activeUsers7d: number;
  totalWorkspaces: number;
  totalWorkflows: number;
  totalExecutions: number;
  aiUsage: {
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    isEstimate: true;
    pricingNote: string;
  };
  recentSignups: AdminUserSummary[];
}

export interface AdminUsersListParams {
  search?: string;
  provider?: 'all' | 'email' | 'google' | 'github';
  testFilter?: 'all' | 'hide_test' | 'only_test';
  sort?: 'signup' | 'lastLogin' | 'lastActive' | 'workflows' | 'cost' | 'provider';
  order?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface AdminAiWindowUsage {
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  requests: number;
}

export interface AdminUserDetail extends AdminUserSummary {
  signupReferrer: string | null;
  signupUtmSource: string | null;
  signupUtmMedium: string | null;
  signupUtmCampaign: string | null;
  sessionsCount: number;
  firstWorkflowCreatedAt: string | null;
  lastWorkflowCreatedAt: string | null;
  lastExecutionAt: string | null;
  planRenewsAt: string | null;
  latestDevice: {
    deviceType: string | null;
    os: string | null;
    browser: string | null;
    ipPrefix: string | null;
    ipHash: string | null;
    city: string | null;
    country: string | null;
    timezone: string | null;
    language: string | null;
    seenAt: string;
  } | null;
  deviceEvents: Array<{
    id: string;
    eventType: string;
    provider: string | null;
    deviceType: string | null;
    os: string | null;
    browser: string | null;
    ipPrefix: string | null;
    ipHash: string | null;
    city: string | null;
    country: string | null;
    timezone: string | null;
    language: string | null;
    createdAt: string;
  }>;
  aiUsage: {
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    today: AdminAiWindowUsage;
    last7d: AdminAiWindowUsage;
    last30d: AdminAiWindowUsage;
    modelBreakdown: Array<{
      model: string;
      requests: number;
      promptTokens: number;
      candidatesTokens: number;
      totalTokens: number;
      estimatedCostUsd: number;
    }>;
    quota: {
      usageDate: string;
      generationUsed: number;
      generationLimit: number;
      generationRemaining: number;
      nodeRunUsed: number;
      nodeRunLimit: number;
      nodeRunRemaining: number;
    };
    keySourceLabel: string;
  };
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    isPersonal: boolean;
    role: string;
    memberCount: number;
    workflowCount: number;
    executionCount: number;
    createdAt: string;
  }>;
  workflows: Array<{
    id: string;
    name: string;
    status: string;
    nodeCount: number;
    triggerType: string;
    createdAt: string;
    updatedAt: string;
    lastRunAt: string | null;
    runCount: number;
    successCount: number;
    failCount: number;
  }>;
  executions: Array<{
    id: string;
    workflowId: string;
    workflowName: string;
    status: string;
    triggerType: string;
    isSimulation: boolean;
    durationMs: number | null;
    startedAt: string;
    finishedAt: string | null;
    errorSummary: string | null;
  }>;
  connectedIntegrations: Array<{
    provider: string;
    connectedAt: string;
    status: 'Healthy' | 'Expired' | 'Revoked' | 'Disconnected';
  }>;
  recentActivity: Array<{
    id: string;
    action: string;
    resourceType: string;
    createdAt: string;
  }>;
}

interface TokenTotals {
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
}

function computeAiCostUsd(promptTokens: number, candidatesTokens: number, totalTokens: number): number {
  if (promptTokens === 0 && candidatesTokens === 0 && totalTokens > 0) {
    return Number(((totalTokens * 0.25) / 1_000_000).toFixed(6));
  }
  return Number(((promptTokens * 0.1 + candidatesTokens * 0.4) / 1_000_000).toFixed(6));
}

function resolveUserProvider(
  lastLoginProvider: string | null,
  accountProviders: string[],
  hasPassword: boolean,
): { primary: string; all: string[] } {
  const all = new Set<string>();
  if (lastLoginProvider && lastLoginProvider.trim().length > 0) {
    all.add(lastLoginProvider.trim().toLowerCase());
  }
  for (const p of accountProviders) {
    if (p.trim()) all.add(p.trim().toLowerCase());
  }
  if (hasPassword) {
    all.add('email');
  }

  let primary = 'email';
  if (lastLoginProvider && lastLoginProvider.trim().length > 0) {
    primary = lastLoginProvider.trim().toLowerCase();
  } else if (accountProviders.includes('google')) {
    primary = 'google';
  } else if (accountProviders.includes('github')) {
    primary = 'github';
  } else if (accountProviders[0]) {
    primary = accountProviders[0].toLowerCase();
  }

  if (all.size === 0) all.add(primary);
  return { primary, all: Array.from(all) };
}

function formatDeviceSummary(ev?: { browser: string | null; os: string | null; deviceType: string | null }): string | null {
  if (!ev) return null;
  const parts = [ev.browser, ev.os].filter((p) => p && p !== 'Unknown');
  if (parts.length > 0) return parts.join(' · ');
  if (ev.deviceType && ev.deviceType !== 'unknown') return ev.deviceType;
  return null;
}

function checkIsTestUser(email: string, flag: boolean): boolean {
  return flag || isTestEmailAddress(email);
}

async function getUserMetricsMap(userIds: string[]): Promise<{
  executionsByUser: Map<string, number>;
  aiByUser: Map<string, TokenTotals>;
  latestDeviceByUser: Map<
    string,
    { browser: string | null; os: string | null; deviceType: string | null; country: string | null }
  >;
}> {
  const executionsByUser = new Map<string, number>();
  const aiByUser = new Map<string, TokenTotals>();
  const latestDeviceByUser = new Map<
    string,
    { browser: string | null; os: string | null; deviceType: string | null; country: string | null }
  >();
  if (userIds.length === 0) {
    return { executionsByUser, aiByUser, latestDeviceByUser };
  }

  const idList = Prisma.join(userIds.map((id) => Prisma.sql`${id}::uuid`));

  const [execRows, auditAiRows, nodeAiRows, deviceRows] = await Promise.all([
    prisma.$queryRaw<Array<{ userId: string; executionCount: bigint }>>`
      SELECT
        COALESCE(e."triggeredById", w."createdById")::text AS "userId",
        COUNT(*)::bigint AS "executionCount"
      FROM "Execution" e
      INNER JOIN "Workflow" w ON w."id" = e."workflowId"
      WHERE e."isSimulation" = false
        AND COALESCE(e."triggeredById", w."createdById") IN (${idList})
      GROUP BY COALESCE(e."triggeredById", w."createdById")
    `,
    prisma.$queryRaw<
      Array<{ userId: string; promptTokens: bigint; candidatesTokens: bigint; totalTokens: bigint }>
    >`
      SELECT
        "userId"::text AS "userId",
        COALESCE(SUM(CASE WHEN (details->'usage'->>'promptTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'promptTokenCount')::bigint ELSE 0 END), 0) AS "promptTokens",
        COALESCE(SUM(CASE WHEN (details->'usage'->>'candidatesTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'candidatesTokenCount')::bigint ELSE 0 END), 0) AS "candidatesTokens",
        COALESCE(SUM(CASE WHEN (details->'usage'->>'totalTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'totalTokenCount')::bigint ELSE 0 END), 0) AS "totalTokens"
      FROM "AuditLog"
      WHERE "action" IN ('ai.workflow.generate', 'ai.workflow.edit', 'ai.workflow.repair_proposed')
        AND "userId" IN (${idList})
      GROUP BY "userId"
    `,
    prisma.$queryRaw<
      Array<{ userId: string; promptTokens: bigint; candidatesTokens: bigint; totalTokens: bigint }>
    >`
      SELECT
        COALESCE(e."triggeredById", w."createdById")::text AS "userId",
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'promptTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'promptTokenCount')::bigint ELSE 0 END), 0) AS "promptTokens",
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'candidatesTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'candidatesTokenCount')::bigint ELSE 0 END), 0) AS "candidatesTokens",
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'totalTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'totalTokenCount')::bigint ELSE 0 END), 0) AS "totalTokens"
      FROM "NodeExecution" ne
      INNER JOIN "Execution" e ON e."id" = ne."executionId"
      INNER JOIN "Workflow" w ON w."id" = e."workflowId"
      WHERE e."isSimulation" = false
        AND ne."outputJson" IS NOT NULL
        AND ne."outputJson" ? 'usageMetadata'
        AND COALESCE(e."triggeredById", w."createdById") IN (${idList})
      GROUP BY COALESCE(e."triggeredById", w."createdById")
    `,
    prisma.$queryRaw<
      Array<{
        userId: string;
        browser: string | null;
        os: string | null;
        deviceType: string | null;
        country: string | null;
      }>
    >`
      SELECT DISTINCT ON ("userId")
        "userId"::text AS "userId",
        "browser",
        "os",
        "deviceType",
        "country"
      FROM "UserActivityEvent"
      WHERE "userId" IN (${idList})
      ORDER BY "userId", "createdAt" DESC
    `,
  ]);

  for (const row of execRows) {
    executionsByUser.set(row.userId, Number(row.executionCount ?? 0));
  }

  for (const row of [...auditAiRows, ...nodeAiRows]) {
    const existing = aiByUser.get(row.userId) ?? {
      promptTokens: 0,
      candidatesTokens: 0,
      totalTokens: 0,
    };
    const prompt = Number(row.promptTokens ?? 0);
    const candidates = Number(row.candidatesTokens ?? 0);
    const total = Number(row.totalTokens ?? 0);
    existing.promptTokens += prompt;
    existing.candidatesTokens += candidates;
    existing.totalTokens += Math.max(total, prompt + candidates);
    aiByUser.set(row.userId, existing);
  }

  for (const row of deviceRows) {
    latestDeviceByUser.set(row.userId, {
      browser: row.browser,
      os: row.os,
      deviceType: row.deviceType,
      country: row.country,
    });
  }

  return { executionsByUser, aiByUser, latestDeviceByUser };
}

function buildTestUserWhere(): Prisma.UserWhereInput {
  return {
    OR: [
      { isTestAccount: true },
      { email: { endsWith: '@example.com', mode: 'insensitive' } },
      { email: { endsWith: '.local', mode: 'insensitive' } },
      { email: { endsWith: '.test', mode: 'insensitive' } },
      { email: { contains: '+test', mode: 'insensitive' } },
    ],
  };
}

function buildUserWhere(params: AdminUsersListParams): Prisma.UserWhereInput {
  const filters: Prisma.UserWhereInput[] = [];
  const q = params.search?.trim();
  if (q) {
    filters.push({
      OR: [
        { email: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
      ],
    });
  }

  if (params.provider && params.provider !== 'all') {
    if (params.provider === 'email') {
      filters.push({
        OR: [
          { lastLoginProvider: 'email' },
          {
            AND: [
              { lastLoginProvider: null },
              { accounts: { none: {} } },
            ],
          },
        ],
      });
    } else {
      filters.push({
        OR: [
          { lastLoginProvider: params.provider },
          { accounts: { some: { provider: params.provider } } },
        ],
      });
    }
  }

  if (params.testFilter === 'only_test') {
    filters.push(buildTestUserWhere());
  } else if (params.testFilter === 'hide_test') {
    filters.push({ NOT: buildTestUserWhere() });
  }

  if (filters.length === 0) return {};
  if (filters.length === 1) return filters[0]!;
  return { AND: filters };
}

function buildUserOrderBy(
  sort: AdminUsersListParams['sort'] = 'signup',
  order: 'asc' | 'desc' = 'desc',
): Prisma.UserOrderByWithRelationInput[] {
  switch (sort) {
    case 'lastLogin':
      return [{ lastLoginAt: { sort: order, nulls: 'last' } }, { createdAt: 'desc' }];
    case 'lastActive':
      return [{ lastActiveAt: { sort: order, nulls: 'last' } }, { createdAt: 'desc' }];
    case 'workflows':
      return [{ createdWorkflows: { _count: order } }, { createdAt: 'desc' }];
    case 'provider':
      return [{ lastLoginProvider: { sort: order, nulls: 'last' } }, { createdAt: 'desc' }];
    case 'signup':
    default:
      return [{ createdAt: order }];
  }
}

function mapRawUserToSummary(
  u: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
    passwordHash: string | null;
    emailVerified: Date | null;
    lastLoginProvider: string | null;
    lastLoginAt: Date | null;
    lastActiveAt: Date | null;
    loginCount: number;
    timezone: string;
    signupSource: string | null;
    plan: string;
    planStatus: string;
    isTestAccount: boolean;
    createdAt: Date;
    accounts: Array<{ provider: string }>;
    _count: { workspaceMembers: number; createdWorkflows: number };
  },
  executionsByUser: Map<string, number>,
  aiByUser: Map<string, TokenTotals>,
  latestDeviceByUser: Map<
    string,
    { browser: string | null; os: string | null; deviceType: string | null; country: string | null }
  >,
): AdminUserSummary {
  const ai = aiByUser.get(u.id) ?? { promptTokens: 0, candidatesTokens: 0, totalTokens: 0 };
  const aiTokensUsed = Math.max(ai.totalTokens, ai.promptTokens + ai.candidatesTokens);
  // Never expose passwordHash; use only boolean presence to infer 'email' auth capability
  const resolvedProvider = resolveUserProvider(
    u.lastLoginProvider,
    u.accounts.map((a) => a.provider),
    Boolean(u.passwordHash),
  );
  const dev = latestDeviceByUser.get(u.id);

  return {
    id: u.id,
    name: u.name,
    email: u.email,
    image: u.image,
    provider: resolvedProvider.primary,
    providers: resolvedProvider.all,
    emailVerified: u.emailVerified ? u.emailVerified.toISOString() : null,
    signupDate: u.createdAt.toISOString(),
    signupSource: u.signupSource,
    lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
    lastActiveAt: u.lastActiveAt ? u.lastActiveAt.toISOString() : null,
    loginCount: u.loginCount,
    timezone: u.timezone,
    lastDeviceSummary: formatDeviceSummary(dev),
    lastCountry: dev?.country ?? null,
    workspaceCount: u._count.workspaceMembers,
    workflowCount: u._count.createdWorkflows,
    executionCount: executionsByUser.get(u.id) ?? 0,
    aiTokensUsed,
    estimatedAiCostUsd: computeAiCostUsd(ai.promptTokens, ai.candidatesTokens, aiTokensUsed),
    plan: u.plan || 'free',
    planStatus: u.planStatus || 'active',
    isTestAccount: checkIsTestUser(u.email, u.isTestAccount),
  };
}

export async function listAdminUsers(params: AdminUsersListParams = {}): Promise<{
  users: AdminUserSummary[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(params.limit ?? 25)));
  const sort = params.sort ?? 'signup';
  const order = params.order === 'asc' ? 'asc' : 'desc';
  const where = buildUserWhere(params);

  const userSelect = {
    id: true,
    name: true,
    email: true,
    image: true,
    passwordHash: true,
    emailVerified: true,
    lastLoginProvider: true,
    lastLoginAt: true,
    lastActiveAt: true,
    loginCount: true,
    timezone: true,
    signupSource: true,
    plan: true,
    planStatus: true,
    isTestAccount: true,
    createdAt: true,
    accounts: {
      select: { provider: true },
      take: 5,
    },
    _count: {
      select: {
        workspaceMembers: true,
        createdWorkflows: true,
      },
    },
  } satisfies Prisma.UserSelect;

  if (sort === 'cost') {
    const allFiltered = await prisma.user.findMany({
      where,
      select: userSelect,
      orderBy: { createdAt: 'desc' },
      take: 2000,
    });
    const total = allFiltered.length;
    const { executionsByUser, aiByUser, latestDeviceByUser } = await getUserMetricsMap(
      allFiltered.map((u) => u.id),
    );
    const mapped = allFiltered.map((u) =>
      mapRawUserToSummary(u, executionsByUser, aiByUser, latestDeviceByUser),
    );
    mapped.sort((a, b) =>
      order === 'asc'
        ? a.estimatedAiCostUsd - b.estimatedAiCostUsd
        : b.estimatedAiCostUsd - a.estimatedAiCostUsd,
    );
    const start = (page - 1) * limit;
    return {
      users: mapped.slice(start, start + limit),
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  const [total, rawUsers] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: buildUserOrderBy(sort, order),
      skip: (page - 1) * limit,
      take: limit,
      select: userSelect,
    }),
  ]);

  const { executionsByUser, aiByUser, latestDeviceByUser } = await getUserMetricsMap(
    rawUsers.map((u) => u.id),
  );

  const users = rawUsers.map((u) =>
    mapRawUserToSummary(u, executionsByUser, aiByUser, latestDeviceByUser),
  );

  return {
    users,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export async function getAdminStats(): Promise<AdminStatsResponse> {
  const now = new Date();
  const startOfTodayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    testUsersCount,
    signupsToday,
    signups7d,
    signups30d,
    activeUsers7d,
    totalWorkspaces,
    totalWorkflows,
    totalExecutions,
    auditAiRows,
    nodeAiRows,
    recentResult,
  ] = await Promise.all([
    prisma.user.count(),
    prisma.user.count({ where: buildTestUserWhere() }),
    prisma.user.count({ where: { createdAt: { gte: startOfTodayUtc } } }),
    prisma.user.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
    prisma.user.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    prisma.user.count({
      where: {
        OR: [
          { lastLoginAt: { gte: sevenDaysAgo } },
          { lastActiveAt: { gte: sevenDaysAgo } },
        ],
      },
    }),
    prisma.workspace.count(),
    prisma.workflow.count(),
    prisma.execution.count({ where: { isSimulation: false } }),
    prisma.$queryRaw<
      Array<{ promptTokens: bigint; candidatesTokens: bigint; totalTokens: bigint }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN (details->'usage'->>'promptTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'promptTokenCount')::bigint ELSE 0 END), 0) AS "promptTokens",
        COALESCE(SUM(CASE WHEN (details->'usage'->>'candidatesTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'candidatesTokenCount')::bigint ELSE 0 END), 0) AS "candidatesTokens",
        COALESCE(SUM(CASE WHEN (details->'usage'->>'totalTokenCount') ~ '^[0-9]+$' THEN (details->'usage'->>'totalTokenCount')::bigint ELSE 0 END), 0) AS "totalTokens"
      FROM "AuditLog"
      WHERE "action" IN ('ai.workflow.generate', 'ai.workflow.edit', 'ai.workflow.repair_proposed')
    `,
    prisma.$queryRaw<
      Array<{ promptTokens: bigint; candidatesTokens: bigint; totalTokens: bigint }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'promptTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'promptTokenCount')::bigint ELSE 0 END), 0) AS "promptTokens",
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'candidatesTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'candidatesTokenCount')::bigint ELSE 0 END), 0) AS "candidatesTokens",
        COALESCE(SUM(CASE WHEN (ne."outputJson"->'usageMetadata'->>'totalTokenCount') ~ '^[0-9]+$' THEN (ne."outputJson"->'usageMetadata'->>'totalTokenCount')::bigint ELSE 0 END), 0) AS "totalTokens"
      FROM "NodeExecution" ne
      INNER JOIN "Execution" e ON e."id" = ne."executionId"
      WHERE e."isSimulation" = false
        AND ne."outputJson" IS NOT NULL
        AND ne."outputJson" ? 'usageMetadata'
    `,
    listAdminUsers({ sort: 'signup', order: 'desc', page: 1, limit: 10 }),
  ]);

  let promptTokens = 0;
  let candidatesTokens = 0;
  let totalTokens = 0;
  for (const row of [...auditAiRows, ...nodeAiRows]) {
    const p = Number(row.promptTokens ?? 0);
    const c = Number(row.candidatesTokens ?? 0);
    const t = Number(row.totalTokens ?? 0);
    promptTokens += p;
    candidatesTokens += c;
    totalTokens += Math.max(t, p + c);
  }
  totalTokens = Math.max(totalTokens, promptTokens + candidatesTokens);

  return {
    generatedAt: now.toISOString(),
    totalUsers,
    testUsersCount,
    signupsToday,
    signups7d,
    signups30d,
    activeUsers7d,
    totalWorkspaces,
    totalWorkflows,
    totalExecutions,
    aiUsage: {
      promptTokens,
      candidatesTokens,
      totalTokens,
      estimatedCostUsd: computeAiCostUsd(promptTokens, candidatesTokens, totalTokens),
      isEstimate: true,
      pricingNote: AI_PRICING_NOTE,
    },
    recentSignups: recentResult.users,
  };
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeCredentialStatus(
  healthStatus: string,
  tokenExpiresAt: Date | null,
): 'Healthy' | 'Expired' | 'Revoked' | 'Disconnected' {
  const upper = healthStatus.toUpperCase();
  if (upper === 'REVOKED') return 'Revoked';
  if (upper === 'EXPIRED' || (tokenExpiresAt && tokenExpiresAt.getTime() < Date.now())) {
    return 'Expired';
  }
  if (upper === 'HEALTHY') return 'Healthy';
  if (upper === 'INVALID' || upper === 'INSUFFICIENT_SCOPES') return 'Expired';
  return 'Disconnected';
}

export async function getAdminUserDetail(userId: string): Promise<AdminUserDetail> {
  if (!UUID_REGEX.test(userId)) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      passwordHash: true,
      emailVerified: true,
      lastLoginProvider: true,
      lastLoginAt: true,
      lastActiveAt: true,
      loginCount: true,
      timezone: true,
      signupSource: true,
      signupReferrer: true,
      signupUtmSource: true,
      signupUtmMedium: true,
      signupUtmCampaign: true,
      plan: true,
      planStatus: true,
      planRenewsAt: true,
      isTestAccount: true,
      createdAt: true,
      accounts: {
        select: { provider: true },
        take: 10,
      },
      workspaceMembers: {
        orderBy: { createdAt: 'asc' },
        select: {
          role: true,
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
              isPersonal: true,
              createdAt: true,
              _count: {
                select: {
                  members: true,
                  workflows: true,
                  executions: true,
                },
              },
              credentials: {
                orderBy: { createdAt: 'desc' },
                select: {
                  provider: true,
                  healthStatus: true,
                  tokenExpiresAt: true,
                  createdAt: true,
                },
              },
              integrations: {
                select: {
                  provider: true,
                  status: true,
                  createdAt: true,
                },
              },
            },
          },
        },
      },
      _count: {
        select: {
          workspaceMembers: true,
          createdWorkflows: true,
          sessions: true,
        },
      },
      activityEvents: {
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          eventType: true,
          provider: true,
          deviceType: true,
          os: true,
          browser: true,
          ipPrefix: true,
          ipHash: true,
          city: true,
          country: true,
          timezone: true,
          language: true,
          createdAt: true,
        },
      },
      auditLogs: {
        orderBy: { createdAt: 'desc' },
        take: 15,
        select: {
          id: true,
          action: true,
          resourceType: true,
          createdAt: true,
        },
      },
    },
  });

  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  const now = new Date();
  const startOfTodayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0),
  );
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const todayDateKey = getTodayUtcDateKey(now);

  const workspaceIds = user.workspaceMembers.map((m) => m.workspace.id);

  const [
    { executionsByUser, aiByUser },
    workflowsRaw,
    executionsRaw,
    aiAuditLogsRaw,
    aiNodeExecsRaw,
    dailyQuotaRow,
    loginEventsCount,
  ] = await Promise.all([
    getUserMetricsMap([user.id]),
    prisma.workflow.findMany({
      where: {
        OR: [
          { createdById: user.id },
          ...(workspaceIds.length > 0 ? [{ workspaceId: { in: workspaceIds } }] : []),
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        name: true,
        status: true,
        draftGraphJson: true,
        createdAt: true,
        updatedAt: true,
        versions: {
          orderBy: { version: 'desc' },
          take: 1,
          select: { graphJson: true },
        },
        executions: {
          where: { isSimulation: false },
          select: { status: true, startedAt: true },
        },
      },
    }),
    prisma.execution.findMany({
      where: {
        OR: [
          { triggeredById: user.id },
          ...(workspaceIds.length > 0 ? [{ workspaceId: { in: workspaceIds } }] : []),
        ],
      },
      orderBy: { startedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        workflowId: true,
        status: true,
        triggerType: true,
        isSimulation: true,
        durationMs: true,
        startedAt: true,
        finishedAt: true,
        errorMessage: true,
        workflow: { select: { name: true } },
      },
    }),
    prisma.auditLog.findMany({
      where: {
        userId: user.id,
        action: { in: ['ai.workflow.generate', 'ai.workflow.edit', 'ai.workflow.repair_proposed'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: { details: true, createdAt: true },
    }),
    prisma.nodeExecution.findMany({
      where: {
        execution: {
          isSimulation: false,
          OR: [
            { triggeredById: user.id },
            { workflow: { createdById: user.id } },
          ],
        },
        nodeType: 'ai_text_processor',
      },
      orderBy: { startedAt: 'desc' },
      take: 500,
      select: { outputJson: true, startedAt: true },
    }),
    prisma.dailyAiUsage.findUnique({
      where: { userId_usageDate: { userId: user.id, usageDate: todayDateKey } },
      select: { generationCount: true, nodeRunCount: true },
    }),
    prisma.userActivityEvent.count({
      where: { userId: user.id, eventType: 'login' },
    }),
  ]);

  // Workflow metadata (NEVER include draftGraphJson or node configs!)
  const workflows = workflowsRaw.map((wf) => {
    const graph = (wf.draftGraphJson ?? wf.versions[0]?.graphJson) as {
      nodes?: Array<{ type?: string; category?: string }>;
    } | null;
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const triggerNode = nodes.find(
      (n) => n.category === 'trigger' || (typeof n.type === 'string' && n.type.endsWith('_trigger')),
    );
    let lastRunAt: string | null = null;
    let successCount = 0;
    let failCount = 0;
    for (const ex of wf.executions) {
      if (!lastRunAt || ex.startedAt.toISOString() > lastRunAt) {
        lastRunAt = ex.startedAt.toISOString();
      }
      if (ex.status === 'SUCCESS') successCount += 1;
      else if (ex.status === 'FAILED' || ex.status === 'TIMED_OUT') failCount += 1;
    }

    return {
      id: wf.id,
      name: wf.name,
      status: wf.status,
      nodeCount: nodes.length,
      triggerType: triggerNode?.type ?? 'manual_trigger',
      createdAt: wf.createdAt.toISOString(),
      updatedAt: wf.updatedAt.toISOString(),
      lastRunAt,
      runCount: wf.executions.length,
      successCount,
      failCount,
    };
  });

  const wfCreatedDates = workflows.map((w) => w.createdAt).sort();
  const firstWorkflowCreatedAt = wfCreatedDates[0] ?? null;
  const lastWorkflowCreatedAt = wfCreatedDates[wfCreatedDates.length - 1] ?? null;
  const lastExecutionAt = executionsRaw[0]?.startedAt.toISOString() ?? null;

  // Executions (recent 20, redacted error summary only, never payload JSON)
  const executions = executionsRaw.map((ex) => ({
    id: ex.id,
    workflowId: ex.workflowId,
    workflowName: ex.workflow.name,
    status: ex.status,
    triggerType: ex.triggerType,
    isSimulation: ex.isSimulation,
    durationMs: ex.durationMs,
    startedAt: ex.startedAt.toISOString(),
    finishedAt: ex.finishedAt ? ex.finishedAt.toISOString() : null,
    errorSummary: ex.errorMessage
      ? String(redactSecrets(ex.errorMessage)).slice(0, 200)
      : null,
  }));

  // Integrations (provider + connectedAt + Healthy/Expired status ONLY — never secrets/previews/emails!)
  const integrationByProvider = new Map<
    string,
    { provider: string; connectedAt: string; status: 'Healthy' | 'Expired' | 'Revoked' | 'Disconnected' }
  >();
  for (const membership of user.workspaceMembers) {
    for (const cred of membership.workspace.credentials) {
      const status = normalizeCredentialStatus(cred.healthStatus, cred.tokenExpiresAt);
      const existing = integrationByProvider.get(cred.provider);
      if (!existing || (existing.status !== 'Healthy' && status === 'Healthy')) {
        integrationByProvider.set(cred.provider, {
          provider: cred.provider,
          connectedAt: cred.createdAt.toISOString(),
          status,
        });
      }
    }
    for (const integ of membership.workspace.integrations) {
      if (!integrationByProvider.has(integ.provider) && integ.status === 'CONNECTED') {
        integrationByProvider.set(integ.provider, {
          provider: integ.provider,
          connectedAt: integ.createdAt.toISOString(),
          status: 'Healthy',
        });
      }
    }
  }

  // AI usage windows & model breakdown
  const todayWindow: AdminAiWindowUsage = {
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    requests: 0,
  };
  const window7d: AdminAiWindowUsage = {
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    requests: 0,
  };
  const window30d: AdminAiWindowUsage = {
    promptTokens: 0,
    candidatesTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    requests: 0,
  };
  const modelMap = new Map<
    string,
    { model: string; requests: number; promptTokens: number; candidatesTokens: number; totalTokens: number }
  >();
  let usedOwnKey = false;
  let usedServerKey = false;

  const recordAiSample = (
    ts: Date,
    modelRaw: unknown,
    usage: Record<string, unknown> | undefined,
    keySource?: string,
  ) => {
    if (keySource === 'user') usedOwnKey = true;
    else if (keySource === 'default_server') usedServerKey = true;

    const prompt = Number(usage?.promptTokenCount ?? 0) || 0;
    const candidates = Number(usage?.candidatesTokenCount ?? 0) || 0;
    const total = Math.max(Number(usage?.totalTokenCount ?? 0) || 0, prompt + candidates);
    const model = typeof modelRaw === 'string' && modelRaw.trim() ? modelRaw.trim() : 'unknown';

    const mEntry = modelMap.get(model) ?? {
      model,
      requests: 0,
      promptTokens: 0,
      candidatesTokens: 0,
      totalTokens: 0,
    };
    mEntry.requests += 1;
    mEntry.promptTokens += prompt;
    mEntry.candidatesTokens += candidates;
    mEntry.totalTokens += total;
    modelMap.set(model, mEntry);

    if (ts >= startOfTodayUtc) {
      todayWindow.requests += 1;
      todayWindow.promptTokens += prompt;
      todayWindow.candidatesTokens += candidates;
      todayWindow.totalTokens += total;
    }
    if (ts >= sevenDaysAgo) {
      window7d.requests += 1;
      window7d.promptTokens += prompt;
      window7d.candidatesTokens += candidates;
      window7d.totalTokens += total;
    }
    if (ts >= thirtyDaysAgo) {
      window30d.requests += 1;
      window30d.promptTokens += prompt;
      window30d.candidatesTokens += candidates;
      window30d.totalTokens += total;
    }
  };

  for (const log of aiAuditLogsRaw) {
    const details = (log.details ?? {}) as {
      model?: string;
      keySource?: string;
      usage?: Record<string, unknown>;
    };
    recordAiSample(log.createdAt, details.model, details.usage, details.keySource);
  }
  for (const ne of aiNodeExecsRaw) {
    const out = (ne.outputJson ?? {}) as {
      model?: string;
      usageMetadata?: Record<string, unknown>;
    };
    if (out.usageMetadata) {
      recordAiSample(ne.startedAt, out.model, out.usageMetadata);
    }
  }

  todayWindow.estimatedCostUsd = computeAiCostUsd(
    todayWindow.promptTokens,
    todayWindow.candidatesTokens,
    todayWindow.totalTokens,
  );
  window7d.estimatedCostUsd = computeAiCostUsd(
    window7d.promptTokens,
    window7d.candidatesTokens,
    window7d.totalTokens,
  );
  window30d.estimatedCostUsd = computeAiCostUsd(
    window30d.promptTokens,
    window30d.candidatesTokens,
    window30d.totalTokens,
  );

  const hasOwnGeminiCred = integrationByProvider.get('gemini')?.status === 'Healthy';
  if (hasOwnGeminiCred) usedOwnKey = true;

  const keySourceLabel =
    usedOwnKey && usedServerKey
      ? 'Own Key + Server Key'
      : usedOwnKey
        ? 'Own Gemini Key'
        : usedServerKey
          ? 'Server Default Key'
          : 'Not used yet';

  const ai = aiByUser.get(user.id) ?? { promptTokens: 0, candidatesTokens: 0, totalTokens: 0 };
  const totalTokens = Math.max(ai.totalTokens, ai.promptTokens + ai.candidatesTokens);
  const estimatedCostUsd = computeAiCostUsd(ai.promptTokens, ai.candidatesTokens, totalTokens);

  const resolvedProvider = resolveUserProvider(
    user.lastLoginProvider,
    user.accounts.map((a) => a.provider),
    Boolean(user.passwordHash),
  );
  const latestEv = user.activityEvents[0];

  const generationUsed = dailyQuotaRow?.generationCount ?? 0;
  const nodeRunUsed = dailyQuotaRow?.nodeRunCount ?? 0;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    provider: resolvedProvider.primary,
    providers: resolvedProvider.all,
    emailVerified: user.emailVerified ? user.emailVerified.toISOString() : null,
    signupDate: user.createdAt.toISOString(),
    signupSource: user.signupSource,
    signupReferrer: user.signupReferrer,
    signupUtmSource: user.signupUtmSource,
    signupUtmMedium: user.signupUtmMedium,
    signupUtmCampaign: user.signupUtmCampaign,
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    lastActiveAt: user.lastActiveAt ? user.lastActiveAt.toISOString() : null,
    loginCount: user.loginCount,
    sessionsCount: Math.max(user._count.sessions, loginEventsCount),
    timezone: user.timezone,
    lastDeviceSummary: formatDeviceSummary(latestEv),
    lastCountry: latestEv?.country ?? null,
    workspaceCount: user._count.workspaceMembers,
    workflowCount: user._count.createdWorkflows,
    executionCount: executionsByUser.get(user.id) ?? 0,
    aiTokensUsed: totalTokens,
    estimatedAiCostUsd: estimatedCostUsd,
    firstWorkflowCreatedAt,
    lastWorkflowCreatedAt,
    lastExecutionAt,
    plan: user.plan || 'free',
    planStatus: user.planStatus || 'active',
    planRenewsAt: user.planRenewsAt ? user.planRenewsAt.toISOString() : null,
    isTestAccount: checkIsTestUser(user.email, user.isTestAccount),
    latestDevice: latestEv
      ? {
          deviceType: latestEv.deviceType,
          os: latestEv.os,
          browser: latestEv.browser,
          ipPrefix: latestEv.ipPrefix,
          ipHash: latestEv.ipHash,
          city: latestEv.city,
          country: latestEv.country,
          timezone: latestEv.timezone,
          language: latestEv.language,
          seenAt: latestEv.createdAt.toISOString(),
        }
      : null,
    deviceEvents: user.activityEvents.map((ev) => ({
      id: ev.id,
      eventType: ev.eventType,
      provider: ev.provider,
      deviceType: ev.deviceType,
      os: ev.os,
      browser: ev.browser,
      ipPrefix: ev.ipPrefix,
      ipHash: ev.ipHash,
      city: ev.city,
      country: ev.country,
      timezone: ev.timezone,
      language: ev.language,
      createdAt: ev.createdAt.toISOString(),
    })),
    aiUsage: {
      promptTokens: ai.promptTokens,
      candidatesTokens: ai.candidatesTokens,
      totalTokens,
      estimatedCostUsd,
      today: todayWindow,
      last7d: window7d,
      last30d: window30d,
      modelBreakdown: Array.from(modelMap.values())
        .map((m) => ({
          ...m,
          estimatedCostUsd: computeAiCostUsd(m.promptTokens, m.candidatesTokens, m.totalTokens),
        }))
        .sort((a, b) => b.totalTokens - a.totalTokens),
      quota: {
        usageDate: todayDateKey,
        generationUsed,
        generationLimit: DAILY_DEFAULT_GENERATION_LIMIT,
        generationRemaining: Math.max(0, DAILY_DEFAULT_GENERATION_LIMIT - generationUsed),
        nodeRunUsed,
        nodeRunLimit: DAILY_DEFAULT_NODE_RUN_LIMIT,
        nodeRunRemaining: Math.max(0, DAILY_DEFAULT_NODE_RUN_LIMIT - nodeRunUsed),
      },
      keySourceLabel,
    },
    workspaces: user.workspaceMembers.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      isPersonal: m.workspace.isPersonal,
      role: m.role,
      memberCount: m.workspace._count.members,
      workflowCount: m.workspace._count.workflows,
      executionCount: m.workspace._count.executions,
      createdAt: m.workspace.createdAt.toISOString(),
    })),
    workflows,
    executions,
    connectedIntegrations: Array.from(integrationByProvider.values()),
    recentActivity: user.auditLogs.map((log) => ({
      id: log.id,
      action: log.action,
      resourceType: log.resourceType,
      createdAt: log.createdAt.toISOString(),
    })),
  };
}

export async function deleteAdminTestUser(userId: string): Promise<{ id: string; email: string }> {
  if (!UUID_REGEX.test(userId)) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      isTestAccount: true,
      workspaceMembers: {
        select: {
          role: true,
          workspace: {
            select: {
              id: true,
              isPersonal: true,
              _count: { select: { members: true } },
            },
          },
        },
      },
    },
  });

  if (!user) {
    throw new ApiError(404, 'USER_NOT_FOUND', 'User not found.');
  }

  if (!checkIsTestUser(user.email, user.isTestAccount)) {
    throw new ApiError(
      400,
      'CANNOT_DELETE_REAL_USER',
      'Only flagged test or @example.com/.local accounts can be deleted from the admin console.',
    );
  }

  await prisma.$transaction(async (tx) => {
    for (const m of user.workspaceMembers) {
      if (m.workspace.isPersonal || (m.role === 'OWNER' && m.workspace._count.members === 1)) {
        await tx.workspace.delete({ where: { id: m.workspace.id } });
      }
    }
    await tx.user.delete({ where: { id: user.id } });
  });

  return { id: user.id, email: user.email };
}

export async function deleteAllAdminTestUsers(
  ids?: string[],
): Promise<{ deletedCount: number; deletedEmails: string[] }> {
  const validIds = (ids ?? []).filter((id) => UUID_REGEX.test(id));
  const candidates = await prisma.user.findMany({
    where: {
      ...buildTestUserWhere(),
      ...(validIds.length > 0 ? { id: { in: validIds } } : {}),
    },
    select: { id: true, email: true },
    take: 500,
  });

  const deletedEmails: string[] = [];
  for (const candidate of candidates) {
    await deleteAdminTestUser(candidate.id);
    deletedEmails.push(candidate.email);
  }

  return { deletedCount: deletedEmails.length, deletedEmails };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export async function exportAdminUsersCsv(
  params: Omit<AdminUsersListParams, 'page' | 'limit'> = {},
): Promise<string> {
  const allUsers: AdminUserSummary[] = [];
  let page = 1;
  const maxPages = 100;

  while (page <= maxPages) {
    const res = await listAdminUsers({ ...params, page, limit: 100 });
    allUsers.push(...res.users);
    if (page >= res.pagination.totalPages) break;
    page += 1;
  }

  const headers = [
    'id',
    'name',
    'email',
    'provider',
    'providers',
    'emailVerified',
    'signupDate',
    'signupSource',
    'lastLoginAt',
    'lastActiveAt',
    'loginCount',
    'timezone',
    'lastDevice',
    'lastCountry',
    'workspaceCount',
    'workflowCount',
    'executionCount',
    'aiTokensUsed',
    'estimatedAiCostUsd',
    'plan',
    'planStatus',
    'isTestAccount',
  ];

  const lines = [headers.join(',')];
  for (const u of allUsers) {
    lines.push(
      [
        escapeCsvCell(u.id),
        escapeCsvCell(u.name ?? ''),
        escapeCsvCell(u.email),
        escapeCsvCell(u.provider),
        escapeCsvCell(u.providers.join(';')),
        escapeCsvCell(u.emailVerified ?? ''),
        escapeCsvCell(u.signupDate),
        escapeCsvCell(u.signupSource ?? ''),
        escapeCsvCell(u.lastLoginAt ?? ''),
        escapeCsvCell(u.lastActiveAt ?? ''),
        escapeCsvCell(u.loginCount),
        escapeCsvCell(u.timezone),
        escapeCsvCell(u.lastDeviceSummary ?? ''),
        escapeCsvCell(u.lastCountry ?? ''),
        escapeCsvCell(u.workspaceCount),
        escapeCsvCell(u.workflowCount),
        escapeCsvCell(u.executionCount),
        escapeCsvCell(u.aiTokensUsed),
        escapeCsvCell(u.estimatedAiCostUsd),
        escapeCsvCell(u.plan),
        escapeCsvCell(u.planStatus),
        escapeCsvCell(u.isTestAccount),
      ].join(','),
    );
  }

  return lines.join('\r\n');
}

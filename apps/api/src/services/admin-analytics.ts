import { Prisma, prisma } from '@flowforge/database';
import { ApiError } from '../middleware/error.js';

export const AI_PRICING_NOTE =
  'Estimated using blended Gemini Flash pricing ($0.10/1M input, $0.40/1M output tokens). Actual billing depends on your Google AI tier.';

export interface AdminUserSummary {
  id: string;
  name: string | null;
  email: string;
  image: string | null;
  provider: string;
  signupDate: string;
  lastLoginAt: string | null;
  loginCount: number;
  timezone: string;
  workspaceCount: number;
  workflowCount: number;
  executionCount: number;
  aiTokensUsed: number;
  estimatedAiCostUsd: number;
}

export interface AdminStatsResponse {
  generatedAt: string;
  totalUsers: number;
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
  sort?: 'signup' | 'lastLogin';
  order?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export interface AdminUserDetail extends AdminUserSummary {
  aiUsage: {
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    isPersonal: boolean;
    role: string;
    workflowCount: number;
    executionCount: number;
    createdAt: string;
  }>;
  connectedIntegrations: Array<{
    provider: string;
    status: string;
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

function resolveUserProvider(lastLoginProvider: string | null, accountProviders: string[]): string {
  if (lastLoginProvider && lastLoginProvider.trim().length > 0) {
    return lastLoginProvider.trim();
  }
  if (accountProviders.includes('google')) return 'google';
  if (accountProviders.includes('github')) return 'github';
  if (accountProviders.length > 0 && accountProviders[0]) return accountProviders[0];
  return 'email';
}

async function getUserMetricsMap(userIds: string[]): Promise<{
  executionsByUser: Map<string, number>;
  aiByUser: Map<string, TokenTotals>;
}> {
  const executionsByUser = new Map<string, number>();
  const aiByUser = new Map<string, TokenTotals>();
  if (userIds.length === 0) {
    return { executionsByUser, aiByUser };
  }

  const idList = Prisma.join(userIds.map((id) => Prisma.sql`${id}::uuid`));

  const [execRows, auditAiRows, nodeAiRows] = await Promise.all([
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

  return { executionsByUser, aiByUser };
}

function buildUserSearchWhere(search?: string): Prisma.UserWhereInput {
  const q = search?.trim();
  if (!q) return {};
  return {
    OR: [
      { email: { contains: q, mode: 'insensitive' } },
      { name: { contains: q, mode: 'insensitive' } },
    ],
  };
}

function buildUserOrderBy(
  sort: 'signup' | 'lastLogin' = 'signup',
  order: 'asc' | 'desc' = 'desc',
): Prisma.UserOrderByWithRelationInput[] {
  if (sort === 'lastLogin') {
    return [{ lastLoginAt: { sort: order, nulls: 'last' } }, { createdAt: 'desc' }];
  }
  return [{ createdAt: order }];
}

export async function listAdminUsers(params: AdminUsersListParams = {}): Promise<{
  users: AdminUserSummary[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const limit = Math.min(100, Math.max(1, Math.floor(params.limit ?? 25)));
  const sort = params.sort === 'lastLogin' ? 'lastLogin' : 'signup';
  const order = params.order === 'asc' ? 'asc' : 'desc';
  const where = buildUserSearchWhere(params.search);
  const orderBy = buildUserOrderBy(sort, order);

  const [total, rawUsers] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        lastLoginProvider: true,
        lastLoginAt: true,
        loginCount: true,
        timezone: true,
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
      },
    }),
  ]);

  const userIds = rawUsers.map((u) => u.id);
  const { executionsByUser, aiByUser } = await getUserMetricsMap(userIds);

  const users: AdminUserSummary[] = rawUsers.map((u) => {
    const ai = aiByUser.get(u.id) ?? { promptTokens: 0, candidatesTokens: 0, totalTokens: 0 };
    const aiTokensUsed = Math.max(ai.totalTokens, ai.promptTokens + ai.candidatesTokens);
    return {
      id: u.id,
      name: u.name,
      email: u.email,
      image: u.image,
      provider: resolveUserProvider(
        u.lastLoginProvider,
        u.accounts.map((a) => a.provider),
      ),
      signupDate: u.createdAt.toISOString(),
      lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      loginCount: u.loginCount,
      timezone: u.timezone,
      workspaceCount: u._count.workspaceMembers,
      workflowCount: u._count.createdWorkflows,
      executionCount: executionsByUser.get(u.id) ?? 0,
      aiTokensUsed,
      estimatedAiCostUsd: computeAiCostUsd(ai.promptTokens, ai.candidatesTokens, aiTokensUsed),
    };
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    users,
    pagination: { page, limit, total, totalPages },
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
    prisma.user.count({ where: { createdAt: { gte: startOfTodayUtc } } }),
    prisma.user.count({ where: { createdAt: { gte: sevenDaysAgo } } }),
    prisma.user.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
    prisma.user.count({ where: { lastLoginAt: { gte: sevenDaysAgo } } }),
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
      lastLoginProvider: true,
      lastLoginAt: true,
      loginCount: true,
      timezone: true,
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
                  workflows: true,
                  executions: true,
                },
              },
              integrations: {
                select: {
                  provider: true,
                  status: true,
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

  const { executionsByUser, aiByUser } = await getUserMetricsMap([user.id]);
  const ai = aiByUser.get(user.id) ?? { promptTokens: 0, candidatesTokens: 0, totalTokens: 0 };
  const totalTokens = Math.max(ai.totalTokens, ai.promptTokens + ai.candidatesTokens);
  const estimatedCostUsd = computeAiCostUsd(ai.promptTokens, ai.candidatesTokens, totalTokens);

  const integrationMap = new Map<string, string>();
  for (const membership of user.workspaceMembers) {
    for (const integ of membership.workspace.integrations) {
      if (!integrationMap.has(integ.provider) || integ.status === 'CONNECTED') {
        integrationMap.set(integ.provider, integ.status);
      }
    }
  }

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    provider: resolveUserProvider(
      user.lastLoginProvider,
      user.accounts.map((a) => a.provider),
    ),
    signupDate: user.createdAt.toISOString(),
    lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
    loginCount: user.loginCount,
    timezone: user.timezone,
    workspaceCount: user._count.workspaceMembers,
    workflowCount: user._count.createdWorkflows,
    executionCount: executionsByUser.get(user.id) ?? 0,
    aiTokensUsed: totalTokens,
    estimatedAiCostUsd: estimatedCostUsd,
    aiUsage: {
      promptTokens: ai.promptTokens,
      candidatesTokens: ai.candidatesTokens,
      totalTokens,
      estimatedCostUsd,
    },
    workspaces: user.workspaceMembers.map((m) => ({
      id: m.workspace.id,
      name: m.workspace.name,
      slug: m.workspace.slug,
      isPersonal: m.workspace.isPersonal,
      role: m.role,
      workflowCount: m.workspace._count.workflows,
      executionCount: m.workspace._count.executions,
      createdAt: m.workspace.createdAt.toISOString(),
    })),
    connectedIntegrations: Array.from(integrationMap.entries()).map(([provider, status]) => ({
      provider,
      status,
    })),
    recentActivity: user.auditLogs.map((log) => ({
      id: log.id,
      action: log.action,
      resourceType: log.resourceType,
      createdAt: log.createdAt.toISOString(),
    })),
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Neutralize spreadsheet formula injection (=, +, -, @, tab, CR)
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
  const maxPages = 100; // cap at 10,000 rows per export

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
    'signupDate',
    'lastLoginAt',
    'loginCount',
    'timezone',
    'workspaceCount',
    'workflowCount',
    'executionCount',
    'aiTokensUsed',
    'estimatedAiCostUsd',
  ];

  const lines = [headers.join(',')];
  for (const u of allUsers) {
    lines.push(
      [
        escapeCsvCell(u.id),
        escapeCsvCell(u.name ?? ''),
        escapeCsvCell(u.email),
        escapeCsvCell(u.provider),
        escapeCsvCell(u.signupDate),
        escapeCsvCell(u.lastLoginAt ?? ''),
        escapeCsvCell(u.loginCount),
        escapeCsvCell(u.timezone),
        escapeCsvCell(u.workspaceCount),
        escapeCsvCell(u.workflowCount),
        escapeCsvCell(u.executionCount),
        escapeCsvCell(u.aiTokensUsed),
        escapeCsvCell(u.estimatedAiCostUsd),
      ].join(','),
    );
  }

  return lines.join('\r\n');
}

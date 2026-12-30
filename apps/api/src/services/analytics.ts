import { prisma } from '@flowforge/database';

export interface WorkspaceAnalyticsReport {
  generatedAt: string;
  totals: {
    totalExecutions: number;
    simulationExecutions: number;
    successCount: number;
    failureCount: number;
    cancelledCount: number;
    successRate: number | null;
    failureRate: number | null;
  };
  duration: {
    avgMs: number | null;
    medianMs: number | null;
    p95Ms: number | null;
  };
  records: {
    fetched: number;
    processed: number;
    inserted: number;
    skipped: number;
    failed: number;
  };
  aiUsage: {
    promptTokens: number;
    candidatesTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    isEstimate: true;
    pricingNote: string;
  };
  perNodePerformance: Array<{
    nodeType: string;
    runs: number;
    failures: number;
    failureRate: number;
    avgDurationMs: number;
  }>;
  integrationReliability: Array<{
    provider: string;
    runs: number;
    successes: number;
    failures: number;
    reliabilityPercent: number;
  }>;
  frequentlyFailingNodes: Array<{
    nodeType: string;
    nodeKey: string;
    failureCount: number;
    lastError: string | null;
  }>;
  trends: Array<{
    date: string;
    total: number;
    success: number;
    failed: number;
  }>;
}

function getProviderFromNodeType(nodeType: string): string | null {
  if (nodeType.startsWith('github_')) return 'github';
  if (nodeType.startsWith('google_sheets_')) return 'google_sheets';
  if (nodeType.startsWith('gmail_')) return 'gmail';
  if (nodeType.startsWith('telegram_')) return 'telegram';
  if (nodeType === 'http_request') return 'http_api';
  if (nodeType === 'ai_text_processor') return 'gemini';
  return null;
}

export async function computeWorkspaceAnalytics(
  workspaceId: string,
  filters: { days?: number; workflowId?: string } = {},
): Promise<WorkspaceAnalyticsReport> {
  const sinceDate =
    typeof filters.days === 'number' && filters.days > 0
      ? new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000)
      : undefined;

  const execWhere = {
    workspaceId,
    ...(filters.workflowId ? { workflowId: filters.workflowId } : {}),
    ...(sinceDate ? { startedAt: { gte: sinceDate } } : {}),
  };

  const [executions, simulationExecutions, nodeExecs, aiAuditLogs] = await Promise.all([
    prisma.execution.findMany({
      where: { ...execWhere, isSimulation: false },
      orderBy: { startedAt: 'desc' },
      take: 500,
      select: {
        id: true,
        status: true,
        durationMs: true,
        startedAt: true,
      },
    }),
    prisma.execution.count({ where: { ...execWhere, isSimulation: true } }),
    prisma.nodeExecution.findMany({
      where: { execution: { ...execWhere, isSimulation: false } },
      orderBy: { startedAt: 'desc' },
      take: 2000,
      select: {
        nodeKey: true,
        nodeType: true,
        status: true,
        durationMs: true,
        outputJson: true,
        errorJson: true,
      },
    }),
    prisma.auditLog.findMany({
      where: {
        workspaceId,
        action: { in: ['ai.workflow.generate', 'ai.workflow.edit', 'ai.workflow.repair_proposed'] },
        ...(sinceDate ? { createdAt: { gte: sinceDate } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { details: true },
    }),
  ]);

  const totalExecutions = executions.length;
  const successCount = executions.filter((e) => e.status === 'SUCCESS').length;
  const failureCount = executions.filter((e) => e.status === 'FAILED' || e.status === 'TIMED_OUT').length;
  const cancelledCount = executions.filter((e) => e.status === 'CANCELLED').length;

  const successRate =
    totalExecutions > 0 ? Math.round((successCount / totalExecutions) * 100) : null;
  const failureRate =
    totalExecutions > 0 ? Math.round((failureCount / totalExecutions) * 100) : null;

  const durations = executions
    .map((e) => e.durationMs)
    .filter((d): d is number => typeof d === 'number' && d >= 0)
    .sort((a, b) => a - b);

  const avgMs =
    durations.length > 0
      ? Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length)
      : null;
  const medianMs =
    durations.length > 0
      ? durations[Math.floor(durations.length / 2)] ?? null
      : null;
  const p95Ms =
    durations.length > 0
      ? durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] ?? null
      : null;

  // Records & AI token metrics
  const records = { fetched: 0, processed: 0, inserted: 0, skipped: 0, failed: 0 };
  let promptTokens = 0;
  let candidatesTokens = 0;
  let totalTokens = 0;

  const nodeStats = new Map<
    string,
    { runs: number; failures: number; totalDuration: number; durCount: number }
  >();
  const providerStats = new Map<string, { runs: number; successes: number; failures: number }>();
  const failingNodes = new Map<
    string,
    { nodeType: string; nodeKey: string; failureCount: number; lastError: string | null }
  >();

  for (const ne of nodeExecs) {
    const ns = nodeStats.get(ne.nodeType) ?? {
      runs: 0,
      failures: 0,
      totalDuration: 0,
      durCount: 0,
    };
    ns.runs += 1;
    if (ne.status === 'FAILED' || ne.status === 'TIMED_OUT') ns.failures += 1;
    if (typeof ne.durationMs === 'number') {
      ns.totalDuration += ne.durationMs;
      ns.durCount += 1;
    }
    nodeStats.set(ne.nodeType, ns);

    const provider = getProviderFromNodeType(ne.nodeType);
    if (provider) {
      const ps = providerStats.get(provider) ?? { runs: 0, successes: 0, failures: 0 };
      ps.runs += 1;
      if (ne.status === 'SUCCESS') ps.successes += 1;
      if (ne.status === 'FAILED' || ne.status === 'TIMED_OUT') ps.failures += 1;
      providerStats.set(provider, ps);
    }

    if (ne.status === 'FAILED' || ne.status === 'TIMED_OUT') {
      const key = `${ne.nodeType}:${ne.nodeKey}`;
      const existing = failingNodes.get(key) ?? {
        nodeType: ne.nodeType,
        nodeKey: ne.nodeKey,
        failureCount: 0,
        lastError: null,
      };
      existing.failureCount += 1;
      const errObj = ne.errorJson as { message?: string } | null;
      if (!existing.lastError && errObj?.message) {
        existing.lastError = errObj.message.slice(0, 160);
      }
      failingNodes.set(key, existing);
    }

    if (ne.outputJson && typeof ne.outputJson === 'object') {
      const out = ne.outputJson as Record<string, unknown>;
      const m = out.metrics as Record<string, unknown> | undefined;
      if (m && typeof m === 'object') {
        records.fetched += Number(m.fetched ?? 0) || 0;
        records.processed += Number(m.processed ?? 0) || 0;
        records.inserted += Number(m.inserted ?? 0) || 0;
        records.skipped += Number(m.skipped ?? 0) || 0;
        records.failed += Number(m.failed ?? 0) || 0;
      }

      const usage = out.usageMetadata as Record<string, unknown> | undefined;
      if (usage && typeof usage === 'object') {
        promptTokens += Number(usage.promptTokenCount ?? 0) || 0;
        candidatesTokens += Number(usage.candidatesTokenCount ?? 0) || 0;
        totalTokens += Number(usage.totalTokenCount ?? 0) || 0;
      }
    }
  }

  for (const log of aiAuditLogs) {
    const details = log.details as { usage?: Record<string, unknown> } | null;
    if (details?.usage) {
      promptTokens += Number(details.usage.promptTokenCount ?? 0) || 0;
      candidatesTokens += Number(details.usage.candidatesTokenCount ?? 0) || 0;
      totalTokens += Number(details.usage.totalTokenCount ?? 0) || 0;
    }
  }

  // Approximate Gemini Flash-Lite / Flash blended rate ($0.10 / 1M input, $0.40 / 1M output)
  const estimatedCostUsd = Number(
    ((promptTokens * 0.1 + candidatesTokens * 0.4) / 1_000_000).toFixed(6),
  );

  // 14-day trend buckets
  const trendMap = new Map<string, { total: number; success: number; failed: number }>();
  for (const ex of executions) {
    const day = ex.startedAt.toISOString().slice(0, 10);
    const bucket = trendMap.get(day) ?? { total: 0, success: 0, failed: 0 };
    bucket.total += 1;
    if (ex.status === 'SUCCESS') bucket.success += 1;
    if (ex.status === 'FAILED' || ex.status === 'TIMED_OUT') bucket.failed += 1;
    trendMap.set(day, bucket);
  }
  const trends = Array.from(trendMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-14)
    .map(([date, counts]) => ({ date, ...counts }));

  return {
    generatedAt: new Date().toISOString(),
    totals: {
      totalExecutions,
      simulationExecutions,
      successCount,
      failureCount,
      cancelledCount,
      successRate,
      failureRate,
    },
    duration: { avgMs, medianMs, p95Ms },
    records,
    aiUsage: {
      promptTokens,
      candidatesTokens,
      totalTokens,
      estimatedCostUsd,
      isEstimate: true,
      pricingNote:
        'Estimated using blended Gemini Flash pricing ($0.10/1M input, $0.40/1M output tokens). Actual billing depends on your Google AI tier.',
    },
    perNodePerformance: Array.from(nodeStats.entries())
      .map(([nodeType, s]) => ({
        nodeType,
        runs: s.runs,
        failures: s.failures,
        failureRate: s.runs > 0 ? Math.round((s.failures / s.runs) * 100) : 0,
        avgDurationMs: s.durCount > 0 ? Math.round(s.totalDuration / s.durCount) : 0,
      }))
      .sort((a, b) => b.runs - a.runs),
    integrationReliability: Array.from(providerStats.entries()).map(([provider, s]) => ({
      provider,
      runs: s.runs,
      successes: s.successes,
      failures: s.failures,
      reliabilityPercent: s.runs > 0 ? Math.round((s.successes / s.runs) * 100) : 100,
    })),
    frequentlyFailingNodes: Array.from(failingNodes.values())
      .sort((a, b) => b.failureCount - a.failureCount)
      .slice(0, 10),
    trends,
  };
}

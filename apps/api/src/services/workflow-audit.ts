import crypto from 'node:crypto';
import { prisma, WorkflowStatus } from '@flowforge/database';
import {
  convertDailyUtcCronToLocalTime,
  findWorkflowBlockers,
  normalizeTimezone,
  type WorkflowEdge,
  type WorkflowNode,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { syncWorkflowSchedules } from '../queue/scheduler.js';
import {
  bindMatchingCredentialsToNodes,
  syncVersionNodeCredentials,
} from './credential-binding.js';

const lastAuditByScope = new Map<string, number>();
const AUDIT_COOLDOWN_MS = 20_000;

export function clearWorkflowAuditCooldownForTest(): void {
  lastAuditByScope.clear();
}

/**
 * Resolves a unique workflow name inside `workspaceId` by appending ` (2)`, ` (3)`, etc.
 * whenever an identically named workflow already exists.
 */
export async function resolveUniqueWorkflowName(
  workspaceId: string,
  baseName: string,
): Promise<string> {
  const cleanBase = baseName.trim().replace(/\s+\(\d+\)$/, '').trim() || 'Untitled Workflow';
  const requested = baseName.trim() || 'Untitled Workflow';
  const existing = await prisma.workflow.findMany({
    where: {
      workspaceId,
      OR: [{ name: requested }, { name: { startsWith: `${cleanBase} (` } }],
    },
    select: { name: true },
  });

  const used = new Set(existing.map((w) => w.name.toLowerCase()));
  if (!used.has(requested.toLowerCase())) {
    return requested;
  }

  let index = 2;
  while (used.has(`${cleanBase} (${index})`.toLowerCase())) {
    index++;
  }
  return `${cleanBase} (${index})`;
}

/**
 * Audits ACTIVE workflows:
 * 1) Migrates silent `UTC` schedules when the workflow owner uses a non-UTC local timezone
 *    and normalizes legacy aliases (e.g. Asia/Calcutta -> Asia/Kolkata), notifying the workspace.
 * 2) Pauses any invalid ACTIVE workflow (missing/unhealthy credentials, empty Spreadsheet ID,
 *    disconnected nodes, missing required config) back to DRAFT and creates an owner notification.
 */
export async function auditActiveWorkflows(options: {
  workspaceId?: string;
  env?: Pick<AppEnv, 'GEMINI_DEFAULT_API_KEY'>;
  force?: boolean;
} = {}): Promise<{ pausedWorkflowIds: string[]; migratedScheduleWorkflowIds: string[] }> {
  const scopeKey = options.workspaceId ?? '__all__';
  const lastRun = lastAuditByScope.get(scopeKey) ?? 0;
  if (!options.force && Date.now() - lastRun < AUDIT_COOLDOWN_MS) {
    return { pausedWorkflowIds: [], migratedScheduleWorkflowIds: [] };
  }
  lastAuditByScope.set(scopeKey, Date.now());

  const allowServerGeminiKey = Boolean(
    options.env?.GEMINI_DEFAULT_API_KEY?.trim() || process.env.GEMINI_DEFAULT_API_KEY?.trim(),
  );

  const activeWorkflows = await prisma.workflow.findMany({
    where: {
      status: WorkflowStatus.ACTIVE,
      ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    },
    include: {
      createdBy: { select: { timezone: true } },
      versions: { orderBy: { version: 'desc' }, take: 1 },
    },
  });

  if (activeWorkflows.length === 0) {
    return { pausedWorkflowIds: [], migratedScheduleWorkflowIds: [] };
  }

  const workspaceIds = Array.from(new Set(activeWorkflows.map((w) => w.workspaceId)));
  const allCredentials = await prisma.credential.findMany({
    where: { workspaceId: { in: workspaceIds } },
    select: {
      id: true,
      name: true,
      workspaceId: true,
      provider: true,
      healthStatus: true,
      lastError: true,
      lastVerifiedAt: true,
      createdAt: true,
    },
  });
  const credsByWs = new Map<string, typeof allCredentials>();
  for (const c of allCredentials) {
    const arr = credsByWs.get(c.workspaceId) ?? [];
    arr.push(c);
    credsByWs.set(c.workspaceId, arr);
  }

  const pausedWorkflowIds: string[] = [];
  const migratedScheduleWorkflowIds: string[] = [];

  for (const wf of activeWorkflows) {
    const rawGraph = (wf.draftGraphJson ?? wf.versions[0]?.graphJson) as {
      name?: string;
      description?: string;
      privacyMode?: boolean;
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
    } | null;

    const nodes: WorkflowNode[] = Array.isArray(rawGraph?.nodes)
      ? rawGraph.nodes.map((n) => ({ ...n, config: { ...(n.config ?? {}) } }))
      : [];
    const edges: WorkflowEdge[] = Array.isArray(rawGraph?.edges) ? rawGraph.edges : [];
    const ownerTz = normalizeTimezone(wf.createdBy?.timezone, 'UTC');

    // Check & normalize silent UTC or legacy timezone aliases on schedule_trigger
    let tzChanged = false;
    let migratedFromUtcMsg: string | null = null;
    for (const node of nodes) {
      if (node.type !== 'schedule_trigger') continue;
      const cfg = node.config as Record<string, unknown>;
      const rawTz = String(cfg.timezone ?? 'UTC').trim() || 'UTC';
      const normalized = normalizeTimezone(rawTz, 'UTC');
      if (normalized !== rawTz) {
        cfg.timezone = normalized;
        tzChanged = true;
      }
      if (normalized === 'UTC' && ownerTz !== 'UTC') {
        const cron = String(cfg.cron ?? '0 8 * * *');
        const equiv = convertDailyUtcCronToLocalTime(cron, ownerTz);
        cfg.timezone = ownerTz;
        tzChanged = true;
        migratedFromUtcMsg = equiv
          ? `Schedule "${cron}" was running in UTC (${equiv.utcTime} UTC = ${equiv.localTime} ${ownerTz}) and was updated to ${ownerTz}. Review in the editor if needed.`
          : `Schedule "${cron}" timezone was updated from UTC to ${ownerTz}.`;
      }
    }

    // Auto-bind matching healthy workspace credentials before evaluating blockers
    const wsCreds = credsByWs.get(wf.workspaceId) ?? [];
    const bound = bindMatchingCredentialsToNodes(nodes, wsCreds);
    const effectiveNodes = bound.nodes;

    if (tzChanged || bound.changed) {
      const nextGraph = {
        ...(rawGraph ?? { name: wf.name, privacyMode: wf.privacyMode }),
        nodes: effectiveNodes,
        edges,
      };
      await prisma.workflow.update({
        where: { id: wf.id },
        data: {
          draftGraphJson: nextGraph as object,
          revision: { increment: 1 },
        },
      });
      if (bound.changed) {
        await syncVersionNodeCredentials(wf.currentVersionId, effectiveNodes);
      }
      if (tzChanged) {
        await syncWorkflowSchedules(wf.id, wf.workspaceId, effectiveNodes, true);
        migratedScheduleWorkflowIds.push(wf.id);
      }

      if (migratedFromUtcMsg) {
        await prisma.notification.create({
          data: {
            id: crypto.randomUUID(),
            workspaceId: wf.workspaceId,
            workflowId: wf.id,
            type: 'SCHEDULE_TIMEZONE_MIGRATED',
            severity: 'warning',
            title: `Schedule timezone updated: ${wf.name}`,
            message: migratedFromUtcMsg,
          },
        });
      }
    }

    // Check activation blockers
    const blockers = findWorkflowBlockers(effectiveNodes, edges, wsCreds, { allowServerGeminiKey });
    if (blockers.length > 0) {
      await prisma.workflow.update({
        where: { id: wf.id },
        data: { status: WorkflowStatus.DRAFT },
      });
      await syncWorkflowSchedules(wf.id, wf.workspaceId, [], false);
      await prisma.webhookEndpoint.updateMany({
        where: { workflowId: wf.id },
        data: { enabled: false },
      });

      const summaryReasons = blockers.slice(0, 3).map((b) => b.message).join(' ');
      await prisma.notification.create({
        data: {
          id: crypto.randomUUID(),
          workspaceId: wf.workspaceId,
          workflowId: wf.id,
          type: 'WORKFLOW_PAUSED_INVALID',
          severity: 'warning',
          title: `Paused invalid active workflow: ${wf.name}`,
          message: `This workflow was returned to Draft because it cannot run reliably: ${summaryReasons}`,
          metadata: { blockers: blockers.map((b) => ({ code: b.code, message: b.message })) },
        },
      });
      pausedWorkflowIds.push(wf.id);
    } else {
      await prisma.notification.updateMany({
        where: {
          workspaceId: wf.workspaceId,
          workflowId: wf.id,
          type: 'WORKFLOW_PAUSED_INVALID',
          readAt: null,
        },
        data: { readAt: new Date() },
      });
    }
  }

  return { pausedWorkflowIds, migratedScheduleWorkflowIds };
}

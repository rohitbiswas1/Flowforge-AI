import { prisma } from '@flowforge/database';
import {
  findWorkflowBlockers,
  getNodeDefinition,
  type WorkflowEdge,
  type WorkflowNode,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';

export interface WorkspaceCredentialOption {
  id: string;
  name: string;
  provider: string;
  healthStatus: string;
  lastError: string | null;
  lastVerifiedAt: Date | null;
  createdAt: Date;
}

/**
 * Picks the best healthy credential for a provider, preferring recently verified credentials.
 */
function pickBestHealthyCredential(
  credentials: WorkspaceCredentialOption[],
  provider: string,
): WorkspaceCredentialOption | undefined {
  return credentials
    .filter((c) => c.provider === provider && c.healthStatus === 'HEALTHY')
    .sort((a, b) => {
      const ta = (a.lastVerifiedAt ?? a.createdAt).getTime();
      const tb = (b.lastVerifiedAt ?? b.createdAt).getTime();
      return tb - ta;
    })[0];
}

/**
 * Auto-binds missing or deleted credentialIds on workflow nodes when a matching HEALTHY
 * workspace credential exists for that node's provider.
 */
export function bindMatchingCredentialsToNodes(
  nodes: WorkflowNode[],
  credentials: WorkspaceCredentialOption[],
  onlyProvider?: string,
): { nodes: WorkflowNode[]; changed: boolean; boundCount: number } {
  const credById = new Map(credentials.map((c) => [c.id, c]));
  let changed = false;
  let boundCount = 0;

  const nextNodes = nodes.map((node) => {
    const def = getNodeDefinition(node.type);
    if (!def?.requiresCredential || !def.credentialProvider) return node;
    if (onlyProvider && def.credentialProvider !== onlyProvider) return node;

    const existing = node.credentialId ? credById.get(node.credentialId) : undefined;
    if (existing && existing.healthStatus === 'HEALTHY') {
      return node;
    }

    const healthyMatch = pickBestHealthyCredential(credentials, def.credentialProvider);
    if (!healthyMatch) return node;

    if (!existing || existing.id !== healthyMatch.id) {
      changed = true;
      boundCount += 1;
      return { ...node, credentialId: healthyMatch.id };
    }
    return node;
  });

  return { nodes: nextNodes, changed, boundCount };
}

export async function autoBindWorkspaceCredentials(
  workspaceId: string,
  nodes: WorkflowNode[],
  onlyProvider?: string,
): Promise<{ nodes: WorkflowNode[]; changed: boolean; boundCount: number }> {
  if (nodes.length === 0) return { nodes, changed: false, boundCount: 0 };

  const credentials = await prisma.credential.findMany({
    where: { workspaceId },
    select: {
      id: true,
      name: true,
      provider: true,
      healthStatus: true,
      lastError: true,
      lastVerifiedAt: true,
      createdAt: true,
    },
  });

  return bindMatchingCredentialsToNodes(nodes, credentials, onlyProvider);
}

/**
 * Computes accurate per-credential workflow usage counts from each workflow's active graph
 * (`draftGraphJson` or latest `WorkflowVersion.graphJson`) so Credentials, Doctor, and Dashboard agree.
 */
export async function getCredentialUsageCounts(workspaceId: string): Promise<Map<string, number>> {
  const workflows = await prisma.workflow.findMany({
    where: { workspaceId },
    select: {
      id: true,
      draftGraphJson: true,
      versions: {
        orderBy: { version: 'desc' },
        take: 1,
        select: { graphJson: true },
      },
    },
  });

  const counts = new Map<string, number>();
  for (const wf of workflows) {
    const graph = (wf.draftGraphJson ?? wf.versions[0]?.graphJson) as {
      nodes?: Array<{ credentialId?: string | null }>;
    } | null;
    const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
    const uniqueCredIds = new Set<string>();
    for (const node of nodes) {
      if (typeof node.credentialId === 'string' && node.credentialId.length > 0) {
        uniqueCredIds.add(node.credentialId);
      }
    }
    for (const credId of uniqueCredIds) {
      counts.set(credId, (counts.get(credId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Syncs `WorkflowNode.credentialId` in the current WorkflowVersion when draft nodes change.
 */
export async function syncVersionNodeCredentials(
  versionId: string | null | undefined,
  nodes: WorkflowNode[],
): Promise<void> {
  if (!versionId || nodes.length === 0) return;
  for (const node of nodes) {
    await prisma.workflowNode.updateMany({
      where: { workflowVersionId: versionId, nodeKey: node.id },
      data: { credentialId: node.credentialId ?? null },
    });
  }
}

/**
 * When a credential is connected or verified as HEALTHY, auto-binds unbound nodes in workspace
 * workflows and clears stale WORKFLOW_PAUSED_INVALID alerts if blockers are now resolved.
 */
export async function reconcileWorkspaceCredentialsAndAlerts(
  workspaceId: string,
  options: {
    onlyProvider?: string;
    workflowId?: string;
    env?: Pick<AppEnv, 'GEMINI_DEFAULT_API_KEY'>;
  } = {},
): Promise<{ updatedWorkflowCount: number; dismissedAlertsCount: number }> {
  const credentials = await prisma.credential.findMany({
    where: { workspaceId },
    select: {
      id: true,
      name: true,
      provider: true,
      healthStatus: true,
      lastError: true,
      lastVerifiedAt: true,
      createdAt: true,
    },
  });

  const workflows = await prisma.workflow.findMany({
    where: {
      workspaceId,
      ...(options.workflowId ? { id: options.workflowId } : {}),
    },
    include: {
      versions: { orderBy: { version: 'desc' }, take: 1 },
    },
  });

  const allowServerGeminiKey = Boolean(
    options.env?.GEMINI_DEFAULT_API_KEY?.trim() || process.env.GEMINI_DEFAULT_API_KEY?.trim(),
  );

  let updatedWorkflowCount = 0;
  const resolvedWorkflowIds: string[] = [];

  for (const wf of workflows) {
    const rawGraph = (wf.draftGraphJson ?? wf.versions[0]?.graphJson) as {
      name?: string;
      description?: string;
      privacyMode?: boolean;
      nodes?: WorkflowNode[];
      edges?: WorkflowEdge[];
    } | null;
    if (!rawGraph || !Array.isArray(rawGraph.nodes)) continue;

    const bound = bindMatchingCredentialsToNodes(
      rawGraph.nodes,
      credentials,
      options.onlyProvider,
    );
    const edges = Array.isArray(rawGraph.edges) ? rawGraph.edges : [];

    if (bound.changed) {
      const nextGraph = { ...rawGraph, nodes: bound.nodes, edges };
      await prisma.workflow.update({
        where: { id: wf.id },
        data: {
          draftGraphJson: nextGraph as object,
          revision: { increment: 1 },
        },
      });
      await syncVersionNodeCredentials(wf.currentVersionId, bound.nodes);
      updatedWorkflowCount += 1;
    }

    const blockers = findWorkflowBlockers(bound.nodes, edges, credentials, {
      allowServerGeminiKey,
    });
    if (blockers.length === 0) {
      resolvedWorkflowIds.push(wf.id);
    }
  }

  let dismissedAlertsCount = 0;
  if (resolvedWorkflowIds.length > 0) {
    const res = await prisma.notification.updateMany({
      where: {
        workspaceId,
        workflowId: { in: resolvedWorkflowIds },
        type: 'WORKFLOW_PAUSED_INVALID',
        readAt: null,
      },
      data: { readAt: new Date() },
    });
    dismissedAlertsCount = res.count;
  }

  return { updatedWorkflowCount, dismissedAlertsCount };
}

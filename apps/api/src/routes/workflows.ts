import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { NodeCategory, prisma, WorkflowStatus, WorkspaceRole, type Prisma } from '@flowforge/database';
import {
  CreateVersionSchema,
  CreateWorkflowSchema,
  findWorkflowBlockers,
  normalizeTimezone,
  SaveDraftSchema,
  SimulateWorkflowRequestSchema,
  UpdateWorkflowSchema,
  validateWorkflowGraph,
  WorkflowGraphSchema,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { simulateWorkflowDag } from '../engine/simulator.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { syncWorkflowSchedules } from '../queue/scheduler.js';
import { recordAuditLog } from '../services/audit.js';
import { selfHealWorkflow } from '../services/self-healer.js';
import {
  autoBindWorkspaceCredentials,
  reconcileWorkspaceCredentialsAndAlerts,
  syncVersionNodeCredentials,
} from '../services/credential-binding.js';
import { resolveUniqueWorkflowName } from '../services/workflow-audit.js';
import { hashWebhookSecret } from './webhooks.js';

function mapNodeCategory(cat: string): NodeCategory {
  const upper = cat.toUpperCase();
  if (upper === 'TRIGGER') return NodeCategory.TRIGGER;
  if (upper === 'LOGIC') return NodeCategory.LOGIC;
  if (upper === 'OUTPUT') return NodeCategory.OUTPUT;
  return NodeCategory.ACTION;
}

export function createWorkflowsRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
  env?: Pick<AppEnv, 'GEMINI_DEFAULT_API_KEY'>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const sortBy = req.query.sortBy === 'createdAt' ? 'createdAt' : 'updatedAt';
      const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc';
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

      const where: Prisma.WorkflowWhereInput = {
        workspaceId,
        ...(status && Object.values(WorkflowStatus).includes(status as WorkflowStatus)
          ? { status: status as WorkflowStatus }
          : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const [workflows, total] = await Promise.all([
        prisma.workflow.findMany({
          where,
          orderBy: { [sortBy]: sortOrder },
          skip: (page - 1) * limit,
          take: limit,
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
            _count: { select: { versions: true, executions: true } },
          },
        }),
        prisma.workflow.count({ where }),
      ]);

      res.json({
        workflows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const data = CreateWorkflowSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;
      const userId = req.authUser!.id;
      const uniqueName = await resolveUniqueWorkflowName(workspaceId, data.name);

      const baseGraph = data.graphJson ?? {
        name: uniqueName,
        description: data.description,
        privacyMode: data.privacyMode ?? false,
        nodes: [],
        edges: [],
      };
      const bound = await autoBindWorkspaceCredentials(
        workspaceId,
        (baseGraph.nodes ?? []) as WorkflowNode[],
      );
      const defaultGraph = {
        ...baseGraph,
        name: uniqueName,
        nodes: bound.nodes,
      };

      const created = await prisma.$transaction(async (tx) => {
        const workflow = await tx.workflow.create({
          data: {
            workspaceId,
            createdById: userId,
            name: uniqueName,
            description: data.description ?? null,
            status: WorkflowStatus.DRAFT,
            privacyMode: data.privacyMode ?? false,
            draftGraphJson: { ...defaultGraph, name: uniqueName } as object,
          },
        });

        const version = await tx.workflowVersion.create({
          data: {
            workflowId: workflow.id,
            version: 1,
            changelog: 'Initial draft',
            createdById: userId,
            graphJson: { ...defaultGraph, name: uniqueName } as object,
            nodes: {
              create: defaultGraph.nodes.map((n) => ({
                nodeKey: n.id,
                type: n.type,
                category: mapNodeCategory(n.category),
                label: n.label,
                positionX: n.position.x,
                positionY: n.position.y,
                config: (n.config ?? {}) as object,
                credentialId: n.credentialId ?? null,
              })),
            },
            connections: {
              create: defaultGraph.edges.map((e) => ({
                edgeKey: e.id,
                sourceNodeKey: e.source,
                targetNodeKey: e.target,
                sourceHandle: e.sourceHandle ?? null,
                targetHandle: e.targetHandle ?? null,
              })),
            },
          },
        });

        return tx.workflow.update({
          where: { id: workflow.id },
          data: { currentVersionId: version.id },
          include: {
            versions: { orderBy: { version: 'desc' }, take: 5 },
          },
        });
      });

      await recordAuditLog({
        workspaceId,
        userId,
        action: 'workflow.create',
        resourceType: 'workflow',
        resourceId: created.id,
        details: { name: created.name },
        ipAddress: req.ip,
      });

      res.status(201).json({ workflow: created });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:workflowId', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workflow = await prisma.workflow.findFirst({
        where: {
          id: req.params.workflowId as string,
          workspaceId: req.workspace!.workspaceId,
        },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
          versions: { orderBy: { version: 'desc' }, take: 10 },
        },
      });

      if (!workflow) {
        throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
      }

      res.json({ workflow });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:workflowId', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const data = UpdateWorkflowSchema.parse(req.body);
      const existing = await prisma.workflow.findFirst({
        where: {
          id: req.params.workflowId as string,
          workspaceId: req.workspace!.workspaceId,
        },
      });

      if (!existing) {
        throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
      }

      const updated = await prisma.workflow.update({
        where: { id: existing.id },
        data: {
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.description !== undefined ? { description: data.description } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.privacyMode !== undefined ? { privacyMode: data.privacyMode } : {}),
        },
      });

      await recordAuditLog({
        workspaceId: req.workspace!.workspaceId,
        userId: req.authUser!.id,
        action: 'workflow.update',
        resourceType: 'workflow',
        resourceId: updated.id,
        details: data as object,
        ipAddress: req.ip,
      });

      res.json({ workflow: updated });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/:workflowId/duplicate',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const existing = await prisma.workflow.findFirst({
          where: {
            id: req.params.workflowId as string,
            workspaceId: req.workspace!.workspaceId,
          },
          include: {
            versions: { orderBy: { version: 'desc' }, take: 1 },
          },
        });

        if (!existing) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const duplicateName = await resolveUniqueWorkflowName(
          req.workspace!.workspaceId,
          existing.name,
        );

        const baseGraph = (existing.draftGraphJson ??
          existing.versions[0]?.graphJson ?? {
            name: duplicateName,
            nodes: [],
            edges: [],
            privacyMode: existing.privacyMode,
          }) as Record<string, unknown>;
        const clonedGraph = { ...baseGraph, name: duplicateName };

        const duplicated = await prisma.$transaction(async (tx) => {
          const wf = await tx.workflow.create({
            data: {
              workspaceId: req.workspace!.workspaceId,
              createdById: req.authUser!.id,
              name: duplicateName,
              description: existing.description,
              status: WorkflowStatus.DRAFT,
              privacyMode: existing.privacyMode,
              draftGraphJson: clonedGraph as object,
            },
          });

          const v1 = await tx.workflowVersion.create({
            data: {
              workflowId: wf.id,
              version: 1,
              changelog: `Duplicated from ${existing.name}`,
              createdById: req.authUser!.id,
              graphJson: clonedGraph as object,
            },
          });

          return tx.workflow.update({
            where: { id: wf.id },
            data: { currentVersionId: v1.id },
          });
        });

        res.status(201).json({ workflow: duplicated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:workflowId',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const existing = await prisma.workflow.findFirst({
          where: {
            id: req.params.workflowId as string,
            workspaceId: req.workspace!.workspaceId,
          },
        });

        if (!existing) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        await prisma.workflow.delete({ where: { id: existing.id } });

        await recordAuditLog({
          workspaceId: req.workspace!.workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.delete',
          resourceType: 'workflow',
          resourceId: existing.id,
          details: { name: existing.name },
          ipAddress: req.ip,
        });

        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:workflowId/versions',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const existing = await prisma.workflow.findFirst({
          where: {
            id: req.params.workflowId as string,
            workspaceId: req.workspace!.workspaceId,
          },
        });

        if (!existing) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const versions = await prisma.workflowVersion.findMany({
          where: { workflowId: existing.id },
          orderBy: { version: 'desc' },
          include: {
            createdBy: { select: { id: true, name: true, email: true } },
          },
        });

        res.json({ versions });
      } catch (err) {
        next(err);
      }
    },
  );

  // Mutable draft persistence with optimistic concurrency control
  router.put(
    '/:workflowId/draft',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = SaveDraftSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const existing = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
        });
        if (!existing) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const isAutosave = Boolean((req.body as { autosave?: boolean })?.autosave);
        if (existing.revision !== data.revision) {
          let isDifferentUserConflict = !isAutosave;
          if (isAutosave) {
            const lastSave = await prisma.auditLog.findFirst({
              where: {
                workspaceId,
                resourceType: 'workflow',
                resourceId: existing.id,
                action: { in: ['workflow.draft_saved', 'workflow.self_healed'] },
              },
              orderBy: { createdAt: 'desc' },
              select: { userId: true },
            });
            isDifferentUserConflict = Boolean(lastSave?.userId && lastSave.userId !== req.authUser!.id);
          }

          if (isDifferentUserConflict) {
            await recordAuditLog({
              workspaceId,
              userId: req.authUser!.id,
              action: 'workflow.revision_conflict',
              resourceType: 'workflow',
              resourceId: existing.id,
              details: { clientRevision: data.revision, serverRevision: existing.revision },
              ipAddress: req.ip,
            });
            throw new ApiError(
              409,
              'REVISION_CONFLICT',
              'Workflow was modified in another session. Please reload the latest draft.',
              { serverRevision: existing.revision, multiUserConflict: isAutosave },
            );
          }
        }

        // Auto-bind matching healthy credentials on unbound nodes, then self-heal and validate
        const bound = await autoBindWorkspaceCredentials(
          workspaceId,
          data.draftGraphJson.nodes as WorkflowNode[],
        );
        const healed = selfHealWorkflow({
          name: data.name ?? existing.name,
          description: data.description ?? existing.description ?? undefined,
          nodes: bound.nodes,
          edges: data.draftGraphJson.edges as WorkflowEdge[],
        });
        const validation = healed.validation;
        if (!validation.valid) {
          const firstErr = validation.issues.find((i) => i.severity === 'error');
          throw new ApiError(
            400,
            'INVALID_WORKFLOW_GRAPH',
            firstErr?.message ?? 'Workflow graph contains structural errors.',
            { issues: validation.issues },
          );
        }
        const healedDraftGraph = {
          ...data.draftGraphJson,
          nodes: healed.graph.nodes,
          edges: healed.graph.edges,
        };

        // Verify any referenced credentialIds belong to this workspace
        const credIds = healedDraftGraph.nodes
          .map((n) => n.credentialId)
          .filter((id): id is string => Boolean(id));
        if (credIds.length > 0) {
          const validCount = await prisma.credential.count({
            where: { workspaceId, id: { in: credIds } },
          });
          if (validCount !== new Set(credIds).size) {
            throw new ApiError(
              403,
              'INVALID_CREDENTIAL_REFERENCE',
              'One or more referenced credentials do not belong to this workspace.',
            );
          }
        }

        const updated = await prisma.workflow.update({
          where: { id: existing.id },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.description !== undefined ? { description: data.description } : {}),
            ...(data.privacyMode !== undefined ? { privacyMode: data.privacyMode } : {}),
            draftGraphJson: healedDraftGraph as object,
            ...(data.viewportJson !== undefined ? { viewportJson: data.viewportJson as object } : {}),
            revision: { increment: 1 },
          },
          select: {
            id: true,
            name: true,
            description: true,
            status: true,
            privacyMode: true,
            revision: true,
            currentVersionId: true,
            updatedAt: true,
          },
        });

        await syncVersionNodeCredentials(updated.currentVersionId, healed.graph.nodes);
        await reconcileWorkspaceCredentialsAndAlerts(workspaceId, {
          workflowId: existing.id,
          env,
        }).catch(() => {});

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.draft_saved',
          resourceType: 'workflow',
          resourceId: existing.id,
          details: { revision: updated.revision, autosave: isAutosave },
          ipAddress: req.ip,
        });

        res.json({
          workflow: updated,
          validation,
          selfHealing: {
            healed: healed.healed,
            fixCount: healed.fixCount,
            summary: healed.summary,
            fixes: healed.fixes,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Create immutable workflow version snapshot
  router.post(
    '/:workflowId/versions',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = CreateVersionSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const existing = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
          include: {
            versions: { orderBy: { version: 'desc' }, take: 1 },
          },
        });
        if (!existing) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const graphToSnapshot = (data.graphJson ??
          existing.draftGraphJson ??
          existing.versions[0]?.graphJson) as {
          name: string;
          description?: string;
          privacyMode?: boolean;
          nodes: Array<{
            id: string;
            type: string;
            category: string;
            label: string;
            position: { x: number; y: number };
            config?: Record<string, unknown>;
            credentialId?: string;
          }>;
          edges: Array<{
            id: string;
            source: string;
            target: string;
            sourceHandle?: string;
            targetHandle?: string;
          }>;
        };

        const validation = validateWorkflowGraph(
          graphToSnapshot.nodes as never,
          graphToSnapshot.edges as never,
        );
        if (!validation.valid) {
          throw new ApiError(
            400,
            'INVALID_WORKFLOW_GRAPH',
            'Cannot create version snapshot for a graph with structural errors.',
            { issues: validation.issues },
          );
        }

        const nextVersionNumber = (existing.versions[0]?.version ?? 0) + 1;

        const result = await prisma.$transaction(async (tx) => {
          const version = await tx.workflowVersion.create({
            data: {
              workflowId: existing.id,
              version: nextVersionNumber,
              changelog: data.changelog ?? `Version ${nextVersionNumber}`,
              createdById: req.authUser!.id,
              graphJson: graphToSnapshot as object,
              nodes: {
                create: graphToSnapshot.nodes.map((n) => ({
                  nodeKey: n.id,
                  type: n.type,
                  category: mapNodeCategory(n.category),
                  label: n.label,
                  positionX: n.position.x,
                  positionY: n.position.y,
                  config: (n.config ?? {}) as object,
                  credentialId: n.credentialId ?? null,
                })),
              },
              connections: {
                create: graphToSnapshot.edges.map((e) => ({
                  edgeKey: e.id,
                  sourceNodeKey: e.source,
                  targetNodeKey: e.target,
                  sourceHandle: e.sourceHandle ?? null,
                  targetHandle: e.targetHandle ?? null,
                })),
              },
            },
            include: {
              createdBy: { select: { id: true, name: true, email: true } },
            },
          });

          const workflow = await tx.workflow.update({
            where: { id: existing.id },
            data: {
              currentVersionId: version.id,
              draftGraphJson: graphToSnapshot as object,
              revision: { increment: 1 },
            },
          });

          return { version, workflow };
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.version.create',
          resourceType: 'workflow_version',
          resourceId: result.version.id,
          details: { workflowId: existing.id, version: nextVersionNumber },
          ipAddress: req.ip,
        });

        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // Restore a historical version as the active mutable draft (without mutating the snapshot)
  router.post(
    '/:workflowId/versions/:versionId/restore',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;
        const versionId = req.params.versionId as string;

        const version = await prisma.workflowVersion.findFirst({
          where: {
            id: versionId,
            workflowId,
            workflow: { workspaceId },
          },
        });
        if (!version) {
          throw new ApiError(404, 'VERSION_NOT_FOUND', 'Workflow version not found.');
        }

        const workflow = await prisma.workflow.update({
          where: { id: workflowId },
          data: {
            draftGraphJson: version.graphJson as object,
            revision: { increment: 1 },
          },
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.version.restore',
          resourceType: 'workflow',
          resourceId: workflowId,
          details: { restoredVersionId: version.id, restoredVersion: version.version },
          ipAddress: req.ip,
        });

        res.json({ workflow, restoredVersion: version });
      } catch (err) {
        next(err);
      }
    },
  );

  // Activate workflow (enables schedules & webhooks)
  router.post(
    '/:workflowId/activate',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const rawGraph = (workflow.draftGraphJson ?? workflow.versions[0]?.graphJson) as {
          nodes?: WorkflowNode[];
          edges?: WorkflowEdge[];
        } | null;
        const rawNodes = Array.isArray(rawGraph?.nodes) ? rawGraph.nodes : [];
        const rawEdges = Array.isArray(rawGraph?.edges) ? rawGraph.edges : [];
        const bound = await autoBindWorkspaceCredentials(workspaceId, rawNodes);
        const healed = selfHealWorkflow({
          name: workflow.name,
          nodes: bound.nodes,
          edges: rawEdges,
        });
        const nodes = healed.graph.nodes;
        const edges = healed.graph.edges;
        const validation = healed.validation;

        const [wsCredentials, authUserRecord] = await Promise.all([
          prisma.credential.findMany({
            where: { workspaceId },
            select: { id: true, provider: true, healthStatus: true, lastError: true },
          }),
          prisma.user.findUnique({
            where: { id: req.authUser!.id },
            select: { timezone: true },
          }),
        ]);

        // Normalize legacy timezone aliases (e.g. Asia/Calcutta -> Asia/Kolkata) and silent UTC
        const userTz = normalizeTimezone(authUserRecord?.timezone, 'UTC');
        let tzNormalized = false;
        for (const node of nodes) {
          if (node.type !== 'schedule_trigger') continue;
          const cfg = (node.config ?? {}) as Record<string, unknown>;
          const curTz = String(cfg.timezone ?? 'UTC').trim() || 'UTC';
          const nextTz =
            curTz === 'UTC' && userTz !== 'UTC'
              ? userTz
              : normalizeTimezone(curTz, userTz);
          if (nextTz !== curTz) {
            cfg.timezone = nextTz;
            node.config = cfg;
            tzNormalized = true;
          }
        }

        const allowServerGeminiKey = Boolean(
          env?.GEMINI_DEFAULT_API_KEY?.trim() || process.env.GEMINI_DEFAULT_API_KEY?.trim(),
        );
        const blockers = findWorkflowBlockers(nodes, edges, wsCredentials, {
          allowServerGeminiKey,
        });

        if (!validation.executionReady || blockers.length > 0) {
          throw new ApiError(
            400,
            'WORKFLOW_NOT_READY',
            blockers[0]?.message ||
              'Resolve all validation errors, missing credentials, and required parameters before activating.',
            { blockers, issues: validation.issues },
          );
        }

        const updated = await prisma.workflow.update({
          where: { id: workflow.id },
          data: {
            status: WorkflowStatus.ACTIVE,
            ...(healed.healed || tzNormalized || bound.changed
              ? {
                  draftGraphJson: { ...(rawGraph ?? {}), nodes, edges } as object,
                  revision: { increment: 1 },
                }
              : {}),
          },
        });
        await syncVersionNodeCredentials(workflow.currentVersionId, nodes);

        await syncWorkflowSchedules(workflow.id, workspaceId, nodes, true);

        const webhookNode = nodes.find((n) => n.type === 'webhook_trigger');
        if (webhookNode) {
          const cfg = (webhookNode.config ?? {}) as Record<string, unknown>;
          const existingHook = await prisma.webhookEndpoint.findUnique({
            where: { workflowId: workflow.id },
          });
          if (existingHook) {
            await prisma.webhookEndpoint.update({
              where: { id: existingHook.id },
              data: {
                enabled: true,
                method: String(cfg.method ?? 'POST'),
                authType: String(cfg.authType ?? 'bearer_token'),
              },
            });
          } else {
            const rawSecret = crypto.randomBytes(24).toString('hex');
            await prisma.webhookEndpoint.create({
              data: {
                workspaceId,
                workflowId: workflow.id,
                pathToken: crypto.randomBytes(12).toString('hex'),
                method: String(cfg.method ?? 'POST'),
                authType: String(cfg.authType ?? 'bearer_token'),
                secretHash: hashWebhookSecret(rawSecret),
                enabled: true,
              },
            });
          }
        }

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.activate',
          resourceType: 'workflow',
          resourceId: workflow.id,
          ipAddress: req.ip,
        });

        res.json({ workflow: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  // Deactivate workflow
  router.post(
    '/:workflowId/deactivate',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const updated = await prisma.workflow.update({
          where: { id: workflow.id },
          data: { status: WorkflowStatus.DRAFT },
        });

        await syncWorkflowSchedules(workflow.id, workspaceId, [], false);
        await prisma.webhookEndpoint.updateMany({
          where: { workflowId: workflow.id },
          data: { enabled: false },
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'workflow.deactivate',
          resourceType: 'workflow',
          resourceId: workflow.id,
          ipAddress: req.ip,
        });

        res.json({ workflow: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  // Get webhook config (metadata only, never secretHash)
  router.get(
    '/:workflowId/webhook',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const endpoint = await prisma.webhookEndpoint.findFirst({
          where: {
            workflowId: req.params.workflowId as string,
            workspaceId: req.workspace!.workspaceId,
          },
          select: {
            id: true,
            pathToken: true,
            method: true,
            authType: true,
            enabled: true,
            lastCalledAt: true,
            createdAt: true,
          },
        });
        res.json({ webhook: endpoint });
      } catch (err) {
        next(err);
      }
    },
  );

  // Rotate webhook secret (returns plaintext secret ONCE)
  router.post(
    '/:workflowId/webhook/rotate-secret',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const rawSecret = `ff_wh_${crypto.randomBytes(24).toString('hex')}`;
        const secretHash = hashWebhookSecret(rawSecret);

        const existing = await prisma.webhookEndpoint.findUnique({ where: { workflowId } });
        const endpoint = existing
          ? await prisma.webhookEndpoint.update({
              where: { id: existing.id },
              data: { secretHash },
              select: { id: true, pathToken: true, method: true, authType: true, enabled: true },
            })
          : await prisma.webhookEndpoint.create({
              data: {
                workspaceId,
                workflowId,
                pathToken: crypto.randomBytes(12).toString('hex'),
                method: 'POST',
                authType: 'bearer_token',
                secretHash,
                enabled: false,
              },
              select: { id: true, pathToken: true, method: true, authType: true, enabled: true },
            });

        res.json({ webhook: endpoint, secret: rawSecret });
      } catch (err) {
        next(err);
      }
    },
  );

  // Validate & auto-heal a workflow graph on demand
  router.post(
    '/:workflowId/validate',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const rawGraph = (req.body?.graph ??
          workflow.draftGraphJson ??
          workflow.versions[0]?.graphJson) as WorkflowGraph | null;
        const nodes = Array.isArray(rawGraph?.nodes) ? rawGraph.nodes : [];
        const edges = Array.isArray(rawGraph?.edges) ? rawGraph.edges : [];

        const healed = selfHealWorkflow({
          name: rawGraph?.name ?? workflow.name,
          description: rawGraph?.description ?? workflow.description ?? undefined,
          nodes,
          edges,
        });

        if (healed.healed && !req.body?.graph) {
          await prisma.workflow.update({
            where: { id: workflow.id },
            data: {
              draftGraphJson: healed.graph as object,
              revision: { increment: 1 },
            },
          });
        }

        res.json({
          valid: healed.validation.valid,
          executionReady: healed.validation.executionReady,
          issues: healed.validation.issues,
          stats: healed.validation.stats,
          graph: healed.graph,
          selfHealing: {
            healed: healed.healed,
            fixCount: healed.fixCount,
            summary: healed.summary,
            fixes: healed.fixes,
          },
        });
      } catch (err) {
        next(err);
      }
    },
  );

  // Safe dry-run simulation (no external side effects)
  router.post(
    '/:workflowId/simulate',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const data = SimulateWorkflowRequestSchema.parse(req.body ?? {});
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const rawGraph = data.graph ?? workflow.draftGraphJson ?? workflow.versions[0]?.graphJson;
        const parsedGraph = WorkflowGraphSchema.safeParse(rawGraph);
        if (!parsedGraph.success) {
          throw new ApiError(400, 'INVALID_GRAPH', 'Workflow graph is invalid and cannot be simulated.');
        }

        const simulation = {
          ...(await simulateWorkflowDag({
            graph: parsedGraph.data as WorkflowGraph,
            sampleInput: data.sampleInput,
            mockOverrides: data.mockOverrides,
          })),
          workflowRevision: workflow.revision,
        };

        if (simulation.selfHealing?.healed && !data.graph) {
          const updatedWf = await prisma.workflow.update({
            where: { id: workflow.id },
            data: {
              draftGraphJson: simulation.selfHealing.graph as object,
              revision: { increment: 1 },
            },
            select: { revision: true },
          });
          simulation.workflowRevision = updatedWf.revision;
        }

        let persistedExecutionId: string | undefined;
        if (data.persistSimulation && workflow.versions[0]) {
          const exec = await prisma.execution.create({
            data: {
              workspaceId,
              workflowId: workflow.id,
              workflowVersionId: workflow.versions[0].id,
              triggeredById: req.authUser!.id,
              status: simulation.status === 'SUCCESS' ? 'SUCCESS' : 'FAILED',
              triggerType: 'SIMULATION',
              isSimulation: true,
              startedAt: new Date(simulation.startedAt),
              finishedAt: new Date(simulation.finishedAt),
              durationMs: Math.round(simulation.durationMs),
              errorMessage: simulation.validationFailures[0] ?? null,
              resultJson: simulation.finalOutput as Prisma.InputJsonValue,
              metadata: {
                isSimulation: true,
                workflowRevision: workflow.revision,
                expectedRecordCount: simulation.expectedRecordCount,
                recordMetrics: { ...simulation.recordMetrics },
                warnings: simulation.warnings,
                emptyPayloadWarning: simulation.emptyPayloadWarning,
                estimatedDurationMs: simulation.estimatedDurationMs,
                actualApiCalls: simulation.actualApiCalls,
                estimatedApiCalls: simulation.estimatedApiCalls,
                estimatedAiTokens: simulation.estimatedAiTokens,
              } as Prisma.InputJsonValue,
              nodeExecutions: {
                create: simulation.nodeResults.map((nr) => ({
                  nodeKey: nr.nodeId,
                  nodeType: nr.nodeType,
                  status: nr.status,
                  durationMs: Math.round(nr.durationMs),
                  inputJson: nr.input as Prisma.InputJsonValue,
                  outputJson: nr.output as Prisma.InputJsonValue,
                  errorJson: nr.errorMessage ? { message: nr.errorMessage } : undefined,
                  logsJson: nr.warnings.map((w) => ({ level: 'warn', message: w })),
                })),
              },
            },
          });
          persistedExecutionId = exec.id;
        }

        res.json({ simulation, executionId: persistedExecutionId });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

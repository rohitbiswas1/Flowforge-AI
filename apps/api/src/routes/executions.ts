import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { ExecutionStatus, prisma, WorkspaceRole, type Prisma } from '@flowforge/database';
import type { WorkflowEdge, WorkflowNode } from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { executionEventBus } from '../queue/events.js';
import {
  enqueueExecutionJob,
  getQueueHealth,
  signalExecutionCancel,
} from '../queue/execution-queue.js';
import { processExecutionById } from '../queue/worker.js';
import { recordAuditLog } from '../services/audit.js';
import { selfHealWorkflow } from '../services/self-healer.js';

const RunWorkflowSchema = z.object({
  input: z.unknown().optional(),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

const CancelExecutionSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

export function createExecutionsRouter(
  encryptionKey: string,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  // List executions
  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const typeFilter = typeof req.query.type === 'string' ? req.query.type : 'all';
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

      const where: Prisma.ExecutionWhereInput = {
        workspaceId,
        ...(typeFilter === 'live'
          ? { isSimulation: false }
          : typeFilter === 'simulation'
            ? { isSimulation: true }
            : {}),
        ...(status && Object.values(ExecutionStatus).includes(status as ExecutionStatus)
          ? { status: status as ExecutionStatus }
          : {}),
        ...(search
          ? {
              workflow: {
                name: { contains: search, mode: 'insensitive' },
              },
            }
          : {}),
      };

      const [executions, total] = await Promise.all([
        prisma.execution.findMany({
          where,
          orderBy: { startedAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
          include: {
            workflow: { select: { id: true, name: true } },
            triggeredBy: { select: { id: true, name: true, email: true } },
            _count: { select: { nodeExecutions: true } },
          },
        }),
        prisma.execution.count({ where }),
      ]);

      res.json({
        executions,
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

  // Queue health
  router.get('/queue/health', requireWorkspaceRole(WorkspaceRole.VIEWER), async (_req, res, next) => {
    try {
      const health = await getQueueHealth();
      res.json(health);
    } catch (err) {
      next(err);
    }
  });

  // Run workflow
  router.post(
    '/workflows/:workflowId/run',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = RunWorkflowSchema.parse(req.body ?? {});
        const workspaceId = req.workspace!.workspaceId;
        const workflowId = req.params.workflowId as string;

        // Idempotency check
        if (data.idempotencyKey) {
          const existingIdem = await prisma.execution.findUnique({
            where: {
              workspaceId_idempotencyKey: {
                workspaceId,
                idempotencyKey: data.idempotencyKey,
              },
            },
          });
          if (existingIdem) {
            res.status(200).json({ execution: existingIdem, deduplicated: true });
            return;
          }
        }

        const workflow = await prisma.workflow.findFirst({
          where: { id: workflowId, workspaceId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!workflow) {
          throw new ApiError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found.');
        }

        const graph = (workflow.draftGraphJson ?? workflow.versions[0]?.graphJson) as {
          name?: string;
          nodes?: WorkflowNode[];
          edges?: WorkflowEdge[];
        } | null;

        const rawNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
        const rawEdges = Array.isArray(graph?.edges) ? graph.edges : [];

        if (rawNodes.length === 0) {
          throw new ApiError(400, 'EMPTY_WORKFLOW', 'Cannot run an empty workflow.');
        }

        const healed = selfHealWorkflow({
          name: workflow.name,
          nodes: rawNodes,
          edges: rawEdges,
        });
        const nodes = healed.graph.nodes;
        const edges = healed.graph.edges;
        const validation = healed.validation;

        if (!validation.valid) {
          const firstErr = validation.issues.find((i) => i.severity === 'error');
          throw new ApiError(
            400,
            'INVALID_WORKFLOW_GRAPH',
            firstErr?.message ?? 'Workflow graph has validation errors.',
            { issues: validation.issues },
          );
        }

        if (healed.healed) {
          await prisma.workflow.update({
            where: { id: workflow.id },
            data: {
              draftGraphJson: { name: workflow.name, nodes, edges } as object,
              revision: { increment: 1 },
            },
          });
        }

        // Verify credential references belong to workspace
        const credIds = nodes.map((n) => n.credentialId).filter((id): id is string => Boolean(id));
        if (credIds.length > 0) {
          const count = await prisma.credential.count({
            where: { workspaceId, id: { in: credIds } },
          });
          if (count !== new Set(credIds).size) {
            throw new ApiError(
              403,
              'INVALID_CREDENTIAL_REFERENCE',
              'Referenced credential does not belong to this workspace.',
            );
          }
        }

        // Ensure an immutable WorkflowVersion snapshot exists for this graph
        let versionId = workflow.currentVersionId;
        const latestVersion = workflow.versions[0];
        const latestJson = latestVersion ? JSON.stringify(latestVersion.graphJson) : '';
        const draftJson = JSON.stringify({ name: workflow.name, nodes, edges });

        if (!versionId || latestJson !== draftJson) {
          const nextVer = (latestVersion?.version ?? 0) + 1;
          const createdVer = await prisma.workflowVersion.create({
            data: {
              workflowId: workflow.id,
              version: nextVer,
              changelog: `Snapshot for execution`,
              createdById: req.authUser!.id,
              graphJson: { name: workflow.name, nodes, edges } as object,
            },
          });
          await prisma.workflow.update({
            where: { id: workflow.id },
            data: { currentVersionId: createdVer.id },
          });
          versionId = createdVer.id;
        }

        const execution = await prisma.execution.create({
          data: {
            workspaceId,
            workflowId: workflow.id,
            workflowVersionId: versionId,
            triggeredById: req.authUser!.id,
            status: ExecutionStatus.QUEUED,
            triggerType: 'manual',
            idempotencyKey: data.idempotencyKey ?? null,
            metadata: {
              input: data.input ?? {},
              ...(healed.healed
                ? {
                    selfHealing: {
                      healed: true,
                      fixCount: healed.fixCount,
                      summary: healed.summary,
                      fixes: healed.fixes,
                    },
                  }
                : {}),
            } as object,
          },
        });

        await executionEventBus.publish({
          id: crypto.randomUUID(),
          executionId: execution.id,
          workflowId: execution.workflowId,
          workspaceId,
          type: 'execution.queued',
          timestamp: new Date().toISOString(),
          status: 'QUEUED',
        });

        const enqueued = await enqueueExecutionJob(execution.id);
        if (!enqueued) {
          // Graceful fallback if Redis is unavailable: run asynchronously in-process
          setImmediate(() => {
            processExecutionById(execution.id, encryptionKey).catch((err) => {
              console.error('[flowforge-api] fallback execution error:', err);
            });
          });
        }

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'execution.start',
          resourceType: 'execution',
          resourceId: execution.id,
          details: { workflowId: workflow.id, triggerType: 'manual' },
          ipAddress: req.ip,
        });

        res.status(202).json({
          execution,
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

  // Get execution details
  router.get('/:executionId', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const execution = await prisma.execution.findFirst({
        where: {
          id: req.params.executionId as string,
          workspaceId: req.workspace!.workspaceId,
        },
        include: {
          workflow: { select: { id: true, name: true } },
          workflowVersion: { select: { id: true, version: true } },
          nodeExecutions: { orderBy: { startedAt: 'asc' } },
        },
      });

      if (!execution) {
        throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution record not found.');
      }

      res.json({ execution });
    } catch (err) {
      next(err);
    }
  });

  // Cancel execution
  router.post(
    '/:executionId/cancel',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = CancelExecutionSchema.parse(req.body ?? {});
        const execution = await prisma.execution.findFirst({
          where: {
            id: req.params.executionId as string,
            workspaceId: req.workspace!.workspaceId,
          },
        });
        if (!execution) {
          throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution record not found.');
        }

        if (
          execution.status !== ExecutionStatus.QUEUED &&
          execution.status !== ExecutionStatus.RUNNING
        ) {
          throw new ApiError(400, 'NOT_CANCELLABLE', `Execution is already ${execution.status}.`);
        }

        const updated = await prisma.execution.update({
          where: { id: execution.id },
          data: {
            status: ExecutionStatus.CANCELLED,
            finishedAt: new Date(),
            cancellationReason: data.reason ?? 'Cancelled by user',
          },
        });

        await signalExecutionCancel(execution.id);
        await executionEventBus.publish({
          id: crypto.randomUUID(),
          executionId: execution.id,
          workflowId: execution.workflowId,
          workspaceId: execution.workspaceId,
          type: 'execution.cancelled',
          timestamp: new Date().toISOString(),
          status: 'CANCELLED',
          message: updated.cancellationReason ?? 'Cancelled by user',
        });

        res.json({ execution: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  // Retry execution as a new execution
  router.post(
    '/:executionId/retry',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const original = await prisma.execution.findFirst({
          where: {
            id: req.params.executionId as string,
            workspaceId: req.workspace!.workspaceId,
          },
        });
        if (!original) {
          throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution record not found.');
        }

        const retryExec = await prisma.execution.create({
          data: {
            workspaceId: original.workspaceId,
            workflowId: original.workflowId,
            workflowVersionId: original.workflowVersionId,
            triggeredById: req.authUser!.id,
            status: ExecutionStatus.QUEUED,
            triggerType: 'retry',
            metadata: {
              ...(typeof original.metadata === 'object' && original.metadata !== null
                ? original.metadata
                : {}),
              retriedFromExecutionId: original.id,
            } as object,
          },
        });

        const enqueued = await enqueueExecutionJob(retryExec.id);
        if (!enqueued) {
          setImmediate(() => {
            processExecutionById(retryExec.id, encryptionKey).catch(() => {});
          });
        }

        res.status(202).json({ execution: retryExec });
      } catch (err) {
        next(err);
      }
    },
  );

  // SSE stream for live execution updates
  router.get(
    '/:executionId/stream',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const executionId = req.params.executionId as string;
        const execution = await prisma.execution.findFirst({
          where: { id: executionId, workspaceId: req.workspace!.workspaceId },
          include: { nodeExecutions: true },
        });
        if (!execution) {
          throw new ApiError(404, 'EXECUTION_NOT_FOUND', 'Execution record not found.');
        }

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        const sendSse = (id: string, eventName: string, payload: unknown) => {
          res.write(`id: ${id}\nevent: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
        };

        // Replay buffered events or persisted state snapshot
        const lastEventId =
          typeof req.headers['last-event-id'] === 'string'
            ? req.headers['last-event-id']
            : undefined;
        const buffered = executionEventBus.getBufferedSince(executionId, lastEventId);

        if (buffered.length > 0) {
          for (const ev of buffered) {
            sendSse(ev.id, ev.type, ev);
          }
        } else {
          // Send persisted state snapshot for reconnect recovery
          sendSse(`snap-${Date.now()}`, 'snapshot', {
            executionId: execution.id,
            status: execution.status,
            nodeExecutions: execution.nodeExecutions,
          });
        }

        const unsubscribe = executionEventBus.subscribe(executionId, (event) => {
          sendSse(event.id, event.type, event);
        });

        const heartbeat = setInterval(() => {
          res.write(`: heartbeat ${Date.now()}\n\n`);
        }, 15000);

        req.on('close', () => {
          clearInterval(heartbeat);
          unsubscribe();
          res.end();
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

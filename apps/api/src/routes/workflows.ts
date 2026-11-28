import { Router, type Request, type Response, type NextFunction } from 'express';
import { NodeCategory, prisma, WorkflowStatus, WorkspaceRole, type Prisma } from '@flowforge/database';
import { CreateWorkflowSchema, UpdateWorkflowSchema } from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';

function mapNodeCategory(cat: string): NodeCategory {
  const upper = cat.toUpperCase();
  if (upper === 'TRIGGER') return NodeCategory.TRIGGER;
  if (upper === 'LOGIC') return NodeCategory.LOGIC;
  if (upper === 'OUTPUT') return NodeCategory.OUTPUT;
  return NodeCategory.ACTION;
}

export function createWorkflowsRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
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

      const defaultGraph = data.graphJson ?? {
        name: data.name,
        description: data.description,
        privacyMode: data.privacyMode ?? false,
        nodes: [],
        edges: [],
      };

      const created = await prisma.$transaction(async (tx) => {
        const workflow = await tx.workflow.create({
          data: {
            workspaceId,
            createdById: userId,
            name: data.name,
            description: data.description ?? null,
            status: WorkflowStatus.DRAFT,
            privacyMode: data.privacyMode ?? false,
          },
        });

        const version = await tx.workflowVersion.create({
          data: {
            workflowId: workflow.id,
            version: 1,
            changelog: 'Initial draft',
            createdById: userId,
            graphJson: defaultGraph as object,
            nodes: {
              create: defaultGraph.nodes.map((n) => ({
                nodeKey: n.id,
                type: n.type,
                category: mapNodeCategory(n.category),
                label: n.label,
                positionX: n.position.x,
                positionY: n.position.y,
                config: (n.config ?? {}) as object,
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

        const latestGraph = existing.versions[0]?.graphJson ?? {
          name: `${existing.name} (Copy)`,
          nodes: [],
          edges: [],
          privacyMode: existing.privacyMode,
        };

        const duplicated = await prisma.$transaction(async (tx) => {
          const wf = await tx.workflow.create({
            data: {
              workspaceId: req.workspace!.workspaceId,
              createdById: req.authUser!.id,
              name: `${existing.name} (Copy)`,
              description: existing.description,
              status: WorkflowStatus.DRAFT,
              privacyMode: existing.privacyMode,
            },
          });

          const v1 = await tx.workflowVersion.create({
            data: {
              workflowId: wf.id,
              version: 1,
              changelog: `Duplicated from ${existing.name}`,
              createdById: req.authUser!.id,
              graphJson: latestGraph as object,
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

  return router;
}

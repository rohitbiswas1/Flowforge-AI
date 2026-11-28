import { Router, type Request, type Response, type NextFunction } from 'express';
import { ExecutionStatus, prisma, WorkspaceRole, type Prisma } from '@flowforge/database';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';

export function createExecutionsRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));

      const where: Prisma.ExecutionWhereInput = {
        workspaceId,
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

  router.get('/:executionId', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const execution = await prisma.execution.findFirst({
        where: {
          id: req.params.executionId as string,
          workspaceId: req.workspace!.workspaceId,
        },
        include: {
          workflow: { select: { id: true, name: true } },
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

  return router;
}

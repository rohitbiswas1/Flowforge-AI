import { Router, type Request, type Response, type NextFunction } from 'express';
import { ExecutionStatus, prisma, WorkflowStatus, WorkspaceRole } from '@flowforge/database';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { computeWorkspaceAnalytics } from '../services/analytics.js';
import { ensureOfficialTemplatesSeeded } from '../services/official-templates.js';

export function createDashboardRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  router.get('/', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      await ensureOfficialTemplatesSeeded().catch(() => {});

      const [
        totalWorkflows,
        activeWorkflows,
        totalExecutions,
        completedExecutions,
        credentialCount,
        recentWorkflows,
        recentExecutions,
        quickTemplates,
      ] = await Promise.all([
        prisma.workflow.count({ where: { workspaceId } }),
        prisma.workflow.count({ where: { workspaceId, status: WorkflowStatus.ACTIVE } }),
        prisma.execution.count({ where: { workspaceId, isSimulation: false } }),
        prisma.execution.count({
          where: { workspaceId, isSimulation: false, status: ExecutionStatus.SUCCESS },
        }),
        prisma.credential.count({ where: { workspaceId } }),
        prisma.workflow.findMany({
          where: { workspaceId },
          orderBy: { updatedAt: 'desc' },
          take: 5,
          select: { id: true, name: true, status: true, updatedAt: true, privacyMode: true },
        }),
        prisma.execution.findMany({
          where: { workspaceId, isSimulation: false },
          orderBy: { startedAt: 'desc' },
          take: 5,
          select: {
            id: true,
            status: true,
            startedAt: true,
            durationMs: true,
            workflow: { select: { id: true, name: true } },
          },
        }),
        prisma.template.findMany({
          take: 3,
          orderBy: { createdAt: 'asc' },
          select: { id: true, slug: true, title: true, description: true, category: true },
        }),
      ]);

      const successRate =
        totalExecutions > 0 ? Math.round((completedExecutions / totalExecutions) * 100) : null;

      res.setHeader('Cache-Control', 'no-store, must-revalidate');
      res.json({
        stats: {
          totalWorkflows,
          activeWorkflows,
          totalExecutions,
          completedExecutions,
          successRate,
        },
        recentWorkflows,
        recentExecutions,
        quickTemplates,
        checklist: {
          hasCreatedWorkflow: totalWorkflows > 0,
          hasAddedCredential: credentialCount > 0,
          hasRunExecution: totalExecutions > 0,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/analytics', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const analytics = await computeWorkspaceAnalytics(workspaceId);
      res.json({ analytics });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

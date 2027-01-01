import { Router, type Request, type Response, type NextFunction } from 'express';
import { prisma, WorkflowStatus, WorkspaceRole, type Prisma } from '@flowforge/database';
import { normalizeTimezone, type WorkflowNode } from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';
import { autoBindWorkspaceCredentials } from '../services/credential-binding.js';
import { ensureOfficialTemplatesSeeded } from '../services/official-templates.js';
import { resolveUniqueWorkflowName } from '../services/workflow-audit.js';

export function createTemplatesRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router();

  router.get('/', requireAuth, async (req, res, next) => {
    try {
      await ensureOfficialTemplatesSeeded();
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

      const where: Prisma.TemplateWhereInput = {
        ...(category && category !== 'All' ? { category } : {}),
        ...(search
          ? {
              OR: [
                { title: { contains: search, mode: 'insensitive' } },
                { description: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      };

      const templates = await prisma.template.findMany({
        where,
        orderBy: { title: 'asc' },
      });

      res.json({ templates });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/workspaces/:workspaceId/use/:templateId',
    requireAuth,
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        await ensureOfficialTemplatesSeeded();
        const template = await prisma.template.findUnique({
          where: { id: req.params.templateId as string },
        });
        if (!template) {
          throw new ApiError(404, 'TEMPLATE_NOT_FOUND', 'Template not found.');
        }

        const graph = (template.graphJson ?? {}) as {
          privacyMode?: boolean;
          nodes?: Array<{
            id: string;
            type: string;
            category: string;
            label: string;
            position: { x: number; y: number };
            config?: Record<string, unknown>;
          }>;
          edges?: Array<{
            id: string;
            source: string;
            target: string;
            sourceHandle?: string;
            targetHandle?: string;
          }>;
        };

        const [userRecord, uniqueName] = await Promise.all([
          prisma.user.findUnique({
            where: { id: req.authUser!.id },
            select: { timezone: true },
          }),
          resolveUniqueWorkflowName(req.workspace!.workspaceId, template.title),
        ]);
        const userTz = normalizeTimezone(userRecord?.timezone, 'UTC');

        const mappedNodes = (graph.nodes ?? []).map((n) => {
          if (n.type !== 'schedule_trigger') return n;
          const cfg = { ...(n.config ?? {}) };
          const curTz = normalizeTimezone(String(cfg.timezone ?? 'UTC'), 'UTC');
          if (curTz === 'UTC' && userTz !== 'UTC') {
            cfg.timezone = userTz;
          } else {
            cfg.timezone = curTz;
          }
          return { ...n, config: cfg };
        });

        const bound = await autoBindWorkspaceCredentials(
          req.workspace!.workspaceId,
          mappedNodes as WorkflowNode[],
        );

        const clonedGraph = {
          ...(graph ?? {}),
          name: uniqueName,
          nodes: bound.nodes,
          edges: graph.edges ?? [],
        };

        const workflow = await prisma.$transaction(async (tx) => {
          const wf = await tx.workflow.create({
            data: {
              workspaceId: req.workspace!.workspaceId,
              createdById: req.authUser!.id,
              name: uniqueName,
              description: template.description,
              status: WorkflowStatus.DRAFT,
              privacyMode: Boolean(graph.privacyMode),
              draftGraphJson: clonedGraph as object,
            },
          });

          const v1 = await tx.workflowVersion.create({
            data: {
              workflowId: wf.id,
              version: 1,
              changelog: `Created from template: ${template.title}`,
              createdById: req.authUser!.id,
              graphJson: clonedGraph as object,
            },
          });

          return tx.workflow.update({
            where: { id: wf.id },
            data: { currentVersionId: v1.id },
          });
        });

        await recordAuditLog({
          workspaceId: req.workspace!.workspaceId,
          userId: req.authUser!.id,
          action: 'template.use',
          resourceType: 'workflow',
          resourceId: workflow.id,
          details: { templateId: template.id, templateSlug: template.slug },
          ipAddress: req.ip,
        });

        res.status(201).json({ workflow });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

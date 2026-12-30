import { Router, type Request, type Response, type NextFunction } from 'express';
import { prisma, WorkspaceRole } from '@flowforge/database';
import {
  AddWorkspaceMemberSchema,
  CreateWorkspaceSchema,
  UpdateWorkspaceMemberRoleSchema,
  UpdateWorkspaceSchema,
} from '@flowforge/shared';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { recordAuditLog } from '../services/audit.js';

export function createWorkspacesRouter(
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (req, res, next) => {
    try {
      const memberships = await prisma.workspaceMember.findMany({
        where: { userId: req.authUser!.id },
        include: {
          workspace: {
            include: {
              _count: {
                select: { members: true, workflows: true },
              },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      res.json({
        workspaces: memberships.map((m) => ({
          id: m.workspace.id,
          name: m.workspace.name,
          slug: m.workspace.slug,
          isPersonal: m.workspace.isPersonal,
          settings: m.workspace.settings,
          role: m.role,
          memberCount: m.workspace._count.members,
          workflowCount: m.workspace._count.workflows,
          createdAt: m.workspace.createdAt,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const data = CreateWorkspaceSchema.parse(req.body);
      const slugBase = data.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 32);
      const slug = `${slugBase || 'workspace'}-${Date.now().toString(36)}`;

      const workspace = await prisma.workspace.create({
        data: {
          name: data.name,
          slug,
          isPersonal: false,
          members: {
            create: {
              userId: req.authUser!.id,
              role: WorkspaceRole.OWNER,
            },
          },
        },
      });

      await recordAuditLog({
        workspaceId: workspace.id,
        userId: req.authUser!.id,
        action: 'workspace.create',
        resourceType: 'workspace',
        resourceId: workspace.id,
        details: { name: workspace.name },
        ipAddress: req.ip,
      });

      res.status(201).json({
        workspace: { ...workspace, role: WorkspaceRole.OWNER },
      });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/:workspaceId',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const data = UpdateWorkspaceSchema.parse(req.body);
        const workspace = await prisma.workspace.update({
          where: { id: req.workspace!.workspaceId },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.settings !== undefined ? { settings: data.settings as object } : {}),
          },
        });

        await recordAuditLog({
          workspaceId: workspace.id,
          userId: req.authUser!.id,
          action: 'workspace.update',
          resourceType: 'workspace',
          resourceId: workspace.id,
          ipAddress: req.ip,
        });

        res.json({ workspace });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:workspaceId',
    requireWorkspaceRole(WorkspaceRole.OWNER),
    async (req, res, next) => {
      try {
        const workspace = await prisma.workspace.findUnique({
          where: { id: req.workspace!.workspaceId },
        });
        if (!workspace) {
          throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
        }
        if (workspace.isPersonal) {
          throw new ApiError(400, 'CANNOT_DELETE_PERSONAL', 'Personal workspace cannot be deleted.');
        }

        await prisma.workspace.delete({ where: { id: workspace.id } });

        await recordAuditLog({
          userId: req.authUser!.id,
          action: 'workspace.delete',
          resourceType: 'workspace',
          resourceId: workspace.id,
          details: { name: workspace.name },
          ipAddress: req.ip,
        });

        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/:workspaceId/members',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const members = await prisma.workspaceMember.findMany({
          where: { workspaceId: req.workspace!.workspaceId },
          include: {
            user: {
              select: { id: true, email: true, name: true, image: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        });
        res.json({ members });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:workspaceId/members',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const data = AddWorkspaceMemberSchema.parse(req.body);
        const targetUser = await prisma.user.findUnique({ where: { email: data.email } });
        if (!targetUser) {
          throw new ApiError(404, 'USER_NOT_FOUND', 'No registered user found with that email.');
        }

        const existing = await prisma.workspaceMember.findUnique({
          where: {
            workspaceId_userId: {
              workspaceId: req.workspace!.workspaceId,
              userId: targetUser.id,
            },
          },
        });
        if (existing) {
          throw new ApiError(409, 'ALREADY_MEMBER', 'User is already a member of this workspace.');
        }

        const member = await prisma.workspaceMember.create({
          data: {
            workspaceId: req.workspace!.workspaceId,
            userId: targetUser.id,
            role: data.role,
          },
          include: {
            user: { select: { id: true, email: true, name: true, image: true } },
          },
        });

        await recordAuditLog({
          workspaceId: req.workspace!.workspaceId,
          userId: req.authUser!.id,
          action: 'workspace.member.add',
          resourceType: 'workspace_member',
          resourceId: member.id,
          details: { targetUserId: targetUser.id, role: data.role },
          ipAddress: req.ip,
        });

        res.status(201).json({ member });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/:workspaceId/members/:memberId',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const data = UpdateWorkspaceMemberRoleSchema.parse(req.body);
        const memberId = req.params.memberId as string;

        const existing = await prisma.workspaceMember.findFirst({
          where: { id: memberId, workspaceId: req.workspace!.workspaceId },
        });
        if (!existing) {
          throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member not found.');
        }

        const updated = await prisma.workspaceMember.update({
          where: { id: memberId },
          data: { role: data.role },
          include: { user: { select: { id: true, email: true, name: true } } },
        });

        res.json({ member: updated });
      } catch (err) {
        next(err);
      }
    },
  );

  router.delete(
    '/:workspaceId/members/:memberId',
    requireWorkspaceRole(WorkspaceRole.ADMIN),
    async (req, res, next) => {
      try {
        const memberId = req.params.memberId as string;
        const existing = await prisma.workspaceMember.findFirst({
          where: { id: memberId, workspaceId: req.workspace!.workspaceId },
        });
        if (!existing) {
          throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Workspace member not found.');
        }
        if (existing.role === WorkspaceRole.OWNER) {
          throw new ApiError(400, 'CANNOT_REMOVE_OWNER', 'Cannot remove the workspace owner.');
        }

        await prisma.workspaceMember.delete({ where: { id: memberId } });
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/:workspaceId/leave',
    requireWorkspaceRole(WorkspaceRole.VIEWER),
    async (req, res, next) => {
      try {
        const workspaceId = req.workspace!.workspaceId;
        const workspace = await prisma.workspace.findUnique({
          where: { id: workspaceId },
          include: {
            members: { select: { id: true, userId: true, role: true } },
          },
        });
        if (!workspace) {
          throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Workspace not found.');
        }
        if (workspace.isPersonal) {
          throw new ApiError(400, 'CANNOT_LEAVE_PERSONAL', 'You cannot leave your personal workspace.');
        }
        const myMembership = workspace.members.find((m) => m.userId === req.authUser!.id);
        if (!myMembership) {
          throw new ApiError(404, 'MEMBER_NOT_FOUND', 'Membership not found.');
        }
        const ownerCount = workspace.members.filter((m) => m.role === WorkspaceRole.OWNER).length;
        if (myMembership.role === WorkspaceRole.OWNER && ownerCount <= 1) {
          throw new ApiError(
            400,
            'SOLE_OWNER_CANNOT_LEAVE',
            'Transfer ownership or delete the workspace instead of leaving as sole owner.',
          );
        }

        await prisma.workspaceMember.delete({ where: { id: myMembership.id } });
        res.status(204).send();
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}

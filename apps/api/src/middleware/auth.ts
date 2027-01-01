import type { NextFunction, Request, Response } from 'express';
import { jwtVerify } from 'jose';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { touchUserSessionActivity } from '../services/user-activity.js';
import { ApiError } from './error.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string | null;
}

export interface WorkspaceContext {
  workspaceId: string;
  role: WorkspaceRole;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
      workspace?: WorkspaceContext;
    }
  }
}

const ROLE_RANK: Record<WorkspaceRole, number> = {
  VIEWER: 1,
  EDITOR: 2,
  ADMIN: 3,
  OWNER: 4,
};

export function createAuthMiddleware(authSecret: string) {
  const secretKey = new TextEncoder().encode(authSecret);

  return async function requireAuth(req: Request, _res: Response, next: NextFunction) {
    try {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      }

      const token = authHeader.slice(7).trim();
      const { payload } = await jwtVerify(token, secretKey, {
        algorithms: ['HS256'],
      });

      const userId = payload.sub;
      if (!userId || typeof userId !== 'string') {
        throw new ApiError(401, 'UNAUTHORIZED', 'Invalid session token.');
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          name: true,
          timezone: true,
          lastLoginAt: true,
          lastActiveAt: true,
          loginCount: true,
          lastLoginProvider: true,
        },
      });

      if (!user) {
        throw new ApiError(401, 'UNAUTHORIZED', 'User account not found.');
      }

      req.authUser = { id: user.id, email: user.email, name: user.name };
      if (process.env.NODE_ENV !== 'test' || req.headers['x-track-activity'] === 'true') {
        void touchUserSessionActivity({ user, req, authSecret });
      }
      next();
    } catch (err) {
      if (err instanceof ApiError) {
        next(err);
        return;
      }
      next(new ApiError(401, 'UNAUTHORIZED', 'Invalid or expired authentication token.'));
    }
  };
}

export function requireWorkspaceRole(minRole: WorkspaceRole = WorkspaceRole.VIEWER) {
  return async function verifyWorkspaceAccess(req: Request, _res: Response, next: NextFunction) {
    try {
      const user = req.authUser;
      if (!user) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Authentication required.');
      }

      const workspaceId =
        (req.params.workspaceId as string | undefined) ||
        (req.headers['x-workspace-id'] as string | undefined);

      if (!workspaceId) {
        throw new ApiError(400, 'WORKSPACE_REQUIRED', 'Workspace ID is required.');
      }

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!uuidRegex.test(workspaceId)) {
        throw new ApiError(400, 'INVALID_WORKSPACE_ID', 'Invalid workspace ID format.');
      }

      const membership = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId,
            userId: user.id,
          },
        },
      });

      if (!membership) {
        throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this workspace.');
      }

      if (ROLE_RANK[membership.role] < ROLE_RANK[minRole]) {
        throw new ApiError(
          403,
          'INSUFFICIENT_PERMISSIONS',
          `This action requires at least ${minRole} role.`,
        );
      }

      req.workspace = {
        workspaceId,
        role: membership.role,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

import crypto from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { ExecutionStatus, prisma, WorkflowStatus } from '@flowforge/database';
import { ApiError } from '../middleware/error.js';
import { enqueueExecutionJob } from '../queue/execution-queue.js';
import { executionEventBus } from '../queue/events.js';
import { recordAuditLog } from '../services/audit.js';

export function hashWebhookSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret).digest('hex');
}

export function verifyHmacSignature(
  payload: string,
  secretHash: string,
  providedSig: string,
): boolean {
  const expected = crypto.createHmac('sha256', secretHash).update(payload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(providedSig.replace(/^sha256=/, ''), 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function createWebhooksRouter() {
  const router = Router();

  const webhookLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: process.env.NODE_ENV === 'test' ? 1000 : 120,
    standardHeaders: true,
    legacyHeaders: false,
  });

  router.all('/:pathToken', webhookLimiter, async (req, res, next) => {
    try {
      const pathToken = req.params.pathToken as string;
      const endpoint = await prisma.webhookEndpoint.findUnique({
        where: { pathToken },
        include: {
          workflow: {
            select: { id: true, workspaceId: true, status: true, currentVersionId: true },
          },
        },
      });

      if (!endpoint || !endpoint.enabled || endpoint.workflow.status !== WorkflowStatus.ACTIVE) {
        throw new ApiError(404, 'WEBHOOK_NOT_ACTIVE', 'Webhook endpoint not found or inactive.');
      }

      if (endpoint.method.toUpperCase() !== req.method.toUpperCase()) {
        throw new ApiError(
          405,
          'METHOD_NOT_ALLOWED',
          `Webhook expects ${endpoint.method}, received ${req.method}.`,
        );
      }

      if (!endpoint.workflow.currentVersionId) {
        throw new ApiError(400, 'NO_ACTIVE_VERSION', 'Workflow has no active version snapshot.');
      }

      // Authenticate webhook request
      if (endpoint.authType === 'bearer_token') {
        const auth = req.headers.authorization;
        if (!auth || !auth.startsWith('Bearer ')) {
          throw new ApiError(401, 'WEBHOOK_UNAUTHORIZED', 'Missing Bearer token.');
        }
        const providedHash = hashWebhookSecret(auth.slice(7).trim());
        const a = Buffer.from(providedHash, 'utf8');
        const b = Buffer.from(endpoint.secretHash, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          throw new ApiError(401, 'WEBHOOK_UNAUTHORIZED', 'Invalid webhook token.');
        }
      } else if (endpoint.authType === 'hmac_signature') {
        const sig = req.headers['x-flowforge-signature'];
        const tsHeader = req.headers['x-flowforge-timestamp'];
        if (typeof sig !== 'string' || typeof tsHeader !== 'string') {
          throw new ApiError(
            401,
            'WEBHOOK_UNAUTHORIZED',
            'Missing X-FlowForge-Signature or X-FlowForge-Timestamp header.',
          );
        }
        const ts = Number(tsHeader);
        if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > 5 * 60 * 1000) {
          throw new ApiError(401, 'WEBHOOK_REPLAY_REJECTED', 'Webhook timestamp expired.');
        }
        const rawBody = JSON.stringify(req.body ?? {});
        if (!verifyHmacSignature(`${tsHeader}.${rawBody}`, endpoint.secretHash, sig)) {
          throw new ApiError(401, 'WEBHOOK_UNAUTHORIZED', 'Invalid HMAC signature.');
        }
      } else {
        throw new ApiError(
          403,
          'WEBHOOK_AUTH_REQUIRED',
          'Unauthenticated webhook execution is disabled.',
        );
      }

      const execution = await prisma.execution.create({
        data: {
          workspaceId: endpoint.workspaceId,
          workflowId: endpoint.workflowId,
          workflowVersionId: endpoint.workflow.currentVersionId,
          status: ExecutionStatus.QUEUED,
          triggerType: 'webhook',
          metadata: {
            input: {
              method: req.method,
              headers: { 'content-type': req.headers['content-type'] ?? null },
              query: req.query,
              body: req.body ?? {},
              receivedAt: new Date().toISOString(),
            },
          } as object,
        },
      });

      await prisma.webhookEndpoint.update({
        where: { id: endpoint.id },
        data: { lastCalledAt: new Date() },
      });

      await executionEventBus.publish({
        id: crypto.randomUUID(),
        executionId: execution.id,
        workflowId: execution.workflowId,
        workspaceId: execution.workspaceId,
        type: 'execution.queued',
        timestamp: new Date().toISOString(),
        status: 'QUEUED',
      });

      await enqueueExecutionJob(execution.id);

      await recordAuditLog({
        workspaceId: endpoint.workspaceId,
        action: 'webhook.trigger',
        resourceType: 'execution',
        resourceId: execution.id,
        details: { workflowId: endpoint.workflowId },
        ipAddress: req.ip,
      });

      res.status(202).json({
        executionId: execution.id,
        status: execution.status,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

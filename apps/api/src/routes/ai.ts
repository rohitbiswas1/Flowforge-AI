import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { decryptSecret, prisma, WorkflowStatus, WorkspaceRole } from '@flowforge/database';
import {
  AiEditRequestSchema,
  AiGenerateRequestSchema,
  validateWorkflowGraph,
  WorkflowGraphSchema,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { redactSecrets } from '../engine/redact.js';
import { recordAuditLog } from '../services/audit.js';
import {
  editWorkflowWithAi,
  generateWorkflowWithAi,
} from '../ai/workflow-generator.js';

const ApproveDraftSchema = z.object({
  graph: WorkflowGraphSchema,
  promptSummary: z.string().max(2000).optional(),
});

export function createAiRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: env.NODE_ENV === 'test' ? 1000 : 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: {
        code: 'AI_RATE_LIMITED',
        message: 'Too many AI generation requests. Please wait a moment.',
      },
    },
  });

  async function resolveGeminiApiKey(workspaceId: string, credentialId?: string): Promise<string> {
    if (credentialId) {
      const cred = await prisma.credential.findFirst({
        where: { id: credentialId, workspaceId, provider: 'gemini' },
      });
      if (!cred) {
        throw new ApiError(
          403,
          'INVALID_CREDENTIAL_REFERENCE',
          'Gemini credential not found in this workspace.',
        );
      }
      return decryptSecret(
        { encryptedData: cred.encryptedData, iv: cred.iv, authTag: cred.authTag },
        env.ENCRYPTION_KEY,
      );
    }

    if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
      return env.GEMINI_API_KEY.trim();
    }

    // Fallback to workspace's first Gemini credential if available
    const wsCred = await prisma.credential.findFirst({
      where: { workspaceId, provider: 'gemini' },
      orderBy: { createdAt: 'desc' },
    });
    if (wsCred) {
      return decryptSecret(
        { encryptedData: wsCred.encryptedData, iv: wsCred.iv, authTag: wsCred.authTag },
        env.ENCRYPTION_KEY,
      );
    }

    throw new ApiError(
      400,
      'GEMINI_NOT_CONFIGURED',
      'Gemini API key is not configured. Set GEMINI_API_KEY on the server or add a Gemini credential in Credentials.',
    );
  }

  router.get('/status', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const wsGeminiCreds = await prisma.credential.findMany({
        where: { workspaceId, provider: 'gemini' },
        select: { id: true, name: true, maskedPreview: true },
      });

      const serverConfigured = Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0);
      res.json({
        configured: serverConfigured || wsGeminiCreds.length > 0,
        serverKeyConfigured: serverConfigured,
        defaultModel: env.GEMINI_DEFAULT_MODEL,
        suggestedModels: Array.from(
          new Set([
            env.GEMINI_DEFAULT_MODEL,
            'gemini-flash-lite-latest',
            'gemini-3.5-flash-lite',
            'gemini-3.1-flash-lite',
            'gemini-3.8-flash',
          ]),
        ),
        workspaceGeminiCredentials: wsGeminiCreds,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/generate',
    aiLimiter,
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = AiGenerateRequestSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const apiKey = await resolveGeminiApiKey(workspaceId, data.credentialId);

        const proposal = await generateWorkflowWithAi({
          prompt: data.prompt,
          language: data.language,
          model: data.model || env.GEMINI_DEFAULT_MODEL,
          apiKey,
          timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'ai.workflow.generate',
          resourceType: 'workflow_proposal',
          details: redactSecrets({
            model: proposal.meta.model,
            latencyMs: proposal.meta.latencyMs,
            detectedLanguage: proposal.detectedLanguage,
            nodeCount: proposal.graph.nodes.length,
            usage: proposal.meta.usage,
          }) as object,
          ipAddress: req.ip,
        });

        res.json({ proposal });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/edit',
    aiLimiter,
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = AiEditRequestSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const apiKey = await resolveGeminiApiKey(workspaceId, data.credentialId);

        const proposal = await editWorkflowWithAi({
          instruction: data.instruction,
          currentGraph: data.currentGraph,
          language: data.language,
          model: data.model || env.GEMINI_DEFAULT_MODEL,
          apiKey,
          timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'ai.workflow.edit',
          resourceType: 'workflow_proposal',
          details: redactSecrets({
            model: proposal.meta.model,
            latencyMs: proposal.meta.latencyMs,
            diff: proposal.diff,
          }) as object,
          ipAddress: req.ip,
        });

        res.json({ proposal });
      } catch (err) {
        next(err);
      }
    },
  );

  // Explicitly save an approved AI-generated workflow as a DRAFT (never auto-activated or executed)
  router.post(
    '/approve-draft',
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      try {
        const data = ApproveDraftSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const userId = req.authUser!.id;

        const validation = validateWorkflowGraph(data.graph.nodes, data.graph.edges);
        if (!validation.valid) {
          throw new ApiError(
            400,
            'INVALID_WORKFLOW_GRAPH',
            validation.issues.find((i) => i.severity === 'error')?.message ??
              'Workflow graph is invalid.',
          );
        }

        const workflow = await prisma.$transaction(async (tx) => {
          const wf = await tx.workflow.create({
            data: {
              workspaceId,
              createdById: userId,
              name: data.graph.name,
              description: data.graph.description ?? null,
              status: WorkflowStatus.DRAFT,
              privacyMode: false,
              draftGraphJson: data.graph as object,
            },
          });

          const v1 = await tx.workflowVersion.create({
            data: {
              workflowId: wf.id,
              version: 1,
              changelog: data.promptSummary
                ? `AI Draft: ${data.promptSummary.slice(0, 120)}`
                : 'AI-generated draft',
              createdById: userId,
              graphJson: data.graph as object,
            },
          });

          return tx.workflow.update({
            where: { id: wf.id },
            data: { currentVersionId: v1.id },
          });
        });

        await recordAuditLog({
          workspaceId,
          userId,
          action: 'ai.workflow.approve_draft',
          resourceType: 'workflow',
          resourceId: workflow.id,
          details: { name: workflow.name },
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

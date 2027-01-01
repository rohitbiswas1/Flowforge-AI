import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma, WorkflowStatus, WorkspaceRole } from '@flowforge/database';
import {
  AiEditRequestSchema,
  AiGenerateRequestSchema,
  normalizeTimezone,
  WorkflowGraphSchema,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { redactSecrets } from '../engine/redact.js';
import {
  consumeDefaultAiQuota,
  getDailyAiUsage,
  refundDefaultAiQuota,
  resolveGeminiCredentialForUser,
} from '../services/default-ai-quota.js';
import { selfHealWorkflow } from '../services/self-healer.js';
import { autoBindWorkspaceCredentials } from '../services/credential-binding.js';
import { resolveUniqueWorkflowName } from '../services/workflow-audit.js';
import { recordAuditLog } from '../services/audit.js';
import {
  editWorkflowWithAi,
  generateWorkflowWithAi,
  validatePromptClarity,
} from '../ai/workflow-generator.js';
import {
  isTextCapableGeminiModel,
  listAvailableGeminiModels,
} from '../ai/gemini-client.js';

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

  router.get('/status', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const workspaceId = req.workspace!.workspaceId;
      const wsGeminiCreds = await prisma.credential.findMany({
        where: { workspaceId, provider: 'gemini' },
        select: { id: true, name: true, maskedPreview: true },
      });

      const serverConfigured = Boolean(
        env.GEMINI_DEFAULT_API_KEY && env.GEMINI_DEFAULT_API_KEY.trim().length > 0,
      );
      let suggestedModels = Array.from(
        new Set([
          env.GEMINI_DEFAULT_MODEL,
          'gemini-2.5-flash',
          'gemini-2.5-flash-lite',
          'gemini-2.0-flash',
        ]),
      );

      if (env.NODE_ENV !== 'test') {
        try {
          const resolved = await resolveGeminiCredentialForUser({
            workspaceId,
            env,
          }).catch(() => null);
          if (resolved?.apiKey) {
            const liveModels = await Promise.race([
              listAvailableGeminiModels(resolved.apiKey),
              new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 1500)),
            ]);
            if (liveModels.length > 0) {
              const filteredLive = liveModels.filter(isTextCapableGeminiModel);
              if (filteredLive.length > 0) {
                suggestedModels = filteredLive.includes(env.GEMINI_DEFAULT_MODEL)
                  ? [
                      env.GEMINI_DEFAULT_MODEL,
                      ...filteredLive.filter((m) => m !== env.GEMINI_DEFAULT_MODEL),
                    ]
                  : filteredLive;
              }
            }
          }
        } catch {
          // Keep safe fallback list if model listing fails transiently
        }
      }

      suggestedModels = Array.from(new Set(suggestedModels.filter(isTextCapableGeminiModel)));
      if (suggestedModels.length === 0) {
        suggestedModels = [env.GEMINI_DEFAULT_MODEL];
      }

      const dailyQuota = await getDailyAiUsage(req.authUser!.id);

      res.json({
        configured: serverConfigured || wsGeminiCreds.length > 0,
        serverKeyConfigured: serverConfigured,
        defaultModel: suggestedModels[0] ?? env.GEMINI_DEFAULT_MODEL,
        suggestedModels,
        workspaceGeminiCredentials: wsGeminiCreds,
        dailyQuota,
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
      let resolvedKeyForRedaction: string | undefined;
      let quotaConsumed = false;
      try {
        const data = AiGenerateRequestSchema.parse(req.body);
        validatePromptClarity(data.prompt);

        const workspaceId = req.workspace!.workspaceId;
        const resolved = await resolveGeminiCredentialForUser({
          workspaceId,
          credentialId: data.credentialId,
          env,
        });
        resolvedKeyForRedaction = resolved.apiKey;

        if (resolved.source === 'default_server') {
          await consumeDefaultAiQuota({ userId: req.authUser!.id, kind: 'generation' });
          quotaConsumed = true;
        }

        const [healthyCreds, userRecord] = await Promise.all([
          prisma.credential.findMany({
            where: { workspaceId, healthStatus: 'HEALTHY' },
            orderBy: { createdAt: 'desc' },
            select: { id: true, provider: true, accountEmail: true },
          }),
          prisma.user.findUnique({
            where: { id: req.authUser!.id },
            select: { timezone: true },
          }),
        ]);

        const reqTz = data.timezone ? normalizeTimezone(data.timezone, 'UTC') : '';
        const profileTz = normalizeTimezone(userRecord?.timezone, 'UTC');
        const effectiveTimezone =
          reqTz && reqTz !== 'UTC'
            ? reqTz
            : profileTz !== 'UTC'
              ? profileTz
              : reqTz || profileTz || 'UTC';

        if (
          reqTz &&
          reqTz !== 'UTC' &&
          (!userRecord?.timezone || normalizeTimezone(userRecord.timezone, 'UTC') === 'UTC' || userRecord.timezone === 'Asia/Calcutta')
        ) {
          await prisma.user
            .update({
              where: { id: req.authUser!.id },
              data: { timezone: reqTz },
            })
            .catch(() => {});
        }

        const proposal = await generateWorkflowWithAi({
          prompt: data.prompt,
          language: data.language,
          model: data.model || env.GEMINI_DEFAULT_MODEL,
          apiKey: resolved.apiKey,
          timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
          workspaceDefaults: {
            connectedCredentials: healthyCreds,
            userTimezone: effectiveTimezone,
          },
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'ai.workflow.generate',
          resourceType: 'workflow_proposal',
          details: redactSecrets(
            {
              model: proposal.meta.model,
              latencyMs: proposal.meta.latencyMs,
              detectedLanguage: proposal.detectedLanguage,
              nodeCount: proposal.graph.nodes.length,
              usage: proposal.meta.usage,
              keySource: resolved.source,
            },
            [resolved.apiKey],
          ) as object,
          ipAddress: req.ip,
        });

        res.json({ proposal });
      } catch (err) {
        if (quotaConsumed) {
          await refundDefaultAiQuota({ userId: req.authUser!.id, kind: 'generation' }).catch(
            () => {},
          );
        }
        if (resolvedKeyForRedaction && err instanceof Error) {
          err.message = String(redactSecrets(err.message, [resolvedKeyForRedaction]));
        }
        next(err);
      }
    },
  );

  router.post(
    '/edit',
    aiLimiter,
    requireWorkspaceRole(WorkspaceRole.EDITOR),
    async (req, res, next) => {
      let resolvedKeyForRedaction: string | undefined;
      let quotaConsumed = false;
      try {
        const data = AiEditRequestSchema.parse(req.body);
        const workspaceId = req.workspace!.workspaceId;
        const resolved = await resolveGeminiCredentialForUser({
          workspaceId,
          credentialId: data.credentialId,
          env,
        });
        resolvedKeyForRedaction = resolved.apiKey;

        if (resolved.source === 'default_server') {
          await consumeDefaultAiQuota({ userId: req.authUser!.id, kind: 'generation' });
          quotaConsumed = true;
        }

        const proposal = await editWorkflowWithAi({
          instruction: data.instruction,
          currentGraph: data.currentGraph,
          language: data.language,
          model: data.model || env.GEMINI_DEFAULT_MODEL,
          apiKey: resolved.apiKey,
          timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
          maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
        });

        await recordAuditLog({
          workspaceId,
          userId: req.authUser!.id,
          action: 'ai.workflow.edit',
          resourceType: 'workflow_proposal',
          details: redactSecrets(
            {
              model: proposal.meta.model,
              latencyMs: proposal.meta.latencyMs,
              diff: proposal.diff,
              usage: proposal.meta.usage,
              keySource: resolved.source,
            },
            [resolved.apiKey],
          ) as object,
          ipAddress: req.ip,
        });

        res.json({ proposal });
      } catch (err) {
        if (quotaConsumed) {
          await refundDefaultAiQuota({ userId: req.authUser!.id, kind: 'generation' }).catch(
            () => {},
          );
        }
        if (resolvedKeyForRedaction && err instanceof Error) {
          err.message = String(redactSecrets(err.message, [resolvedKeyForRedaction]));
        }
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

        const bound = await autoBindWorkspaceCredentials(workspaceId, data.graph.nodes);
        const healed = selfHealWorkflow({ ...data.graph, nodes: bound.nodes });
        const healedGraph = healed.graph;
        const validation = healed.validation;
        if (!validation.valid) {
          throw new ApiError(
            400,
            'INVALID_WORKFLOW_GRAPH',
            validation.issues.find((i) => i.severity === 'error')?.message ??
              'Workflow graph is invalid.',
          );
        }

        const uniqueName = await resolveUniqueWorkflowName(workspaceId, healedGraph.name);
        const savedGraph = { ...healedGraph, name: uniqueName };

        const workflow = await prisma.$transaction(async (tx) => {
          const wf = await tx.workflow.create({
            data: {
              workspaceId,
              createdById: userId,
              name: uniqueName,
              description: savedGraph.description ?? null,
              status: WorkflowStatus.DRAFT,
              privacyMode: false,
              draftGraphJson: savedGraph as object,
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
              graphJson: savedGraph as object,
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
          details: { name: workflow.name, selfHealing: healed.summary || undefined },
          ipAddress: req.ip,
        });

        res.status(201).json({
          workflow,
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

  return router;
}

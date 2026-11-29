import { Router, type Request, type Response, type NextFunction } from 'express';
import { decryptSecret, prisma, WorkspaceRole } from '@flowforge/database';
import {
  DiagnoseRequestSchema,
  DoctorRepairRequestSchema,
  WorkflowGraphSchema,
  type WorkflowGraph,
} from '@flowforge/shared';
import type { AppEnv } from '../config/env.js';
import { requireWorkspaceRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { redactSecrets } from '../engine/redact.js';
import { recordAuditLog } from '../services/audit.js';
import {
  diagnoseWorkflow,
  loadDoctorContextFromDb,
  type DoctorSimulationContext,
} from '../services/workflow-doctor.js';
import { explainAndEstimateWorkflow } from '../services/workflow-explainer.js';
import { repairWorkflowWithAi } from '../ai/workflow-generator.js';

export function createDoctorRouter(
  env: AppEnv,
  requireAuth: (req: Request, res: Response, next: NextFunction) => Promise<void>,
) {
  const router = Router({ mergeParams: true });
  router.use(requireAuth);

  async function resolveGeminiKey(workspaceId: string, credentialId?: string): Promise<string> {
    if (credentialId) {
      const cred = await prisma.credential.findFirst({
        where: { id: credentialId, workspaceId, provider: 'gemini' },
      });
      if (!cred) {
        throw new ApiError(403, 'INVALID_CREDENTIAL_REFERENCE', 'Gemini credential not found in this workspace.');
      }
      return decryptSecret(
        { encryptedData: cred.encryptedData, iv: cred.iv, authTag: cred.authTag },
        env.ENCRYPTION_KEY,
      );
    }
    if (env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0) {
      return env.GEMINI_API_KEY.trim();
    }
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
      'Gemini API key is not configured. Set GEMINI_API_KEY or add a Gemini credential.',
    );
  }

  function extractGraph(
    rawGraph: unknown,
    workflow: { draftGraphJson: unknown; versions: Array<{ graphJson: unknown }> } | null,
  ): WorkflowGraph {
    const candidate = rawGraph ?? workflow?.draftGraphJson ?? workflow?.versions[0]?.graphJson;
    if (!candidate) {
      throw new ApiError(400, 'MISSING_GRAPH', 'Provide a workflowId, executionId, or graph to diagnose.');
    }
    const parsed = WorkflowGraphSchema.safeParse(candidate);
    if (parsed.success) return parsed.data;
    // Allow partial/broken graphs with unknown node types to still be diagnosed
    if (typeof candidate === 'object' && candidate !== null && Array.isArray((candidate as WorkflowGraph).nodes)) {
      return candidate as WorkflowGraph;
    }
    throw new ApiError(400, 'INVALID_GRAPH', 'Provided workflow graph structure is invalid.');
  }

  router.post('/diagnose', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const data = DiagnoseRequestSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;

      const { workflow, execution, credentials, recentRevisionConflicts } =
        await loadDoctorContextFromDb({
          workspaceId,
          workflowId: data.workflowId,
          executionId: data.executionId,
        });

      const graph = extractGraph(data.graph, workflow);

      const report = diagnoseWorkflow({
        workflowId: workflow?.id ?? data.workflowId,
        workflowName: workflow?.name ?? graph.name,
        workflowDescription: workflow?.description ?? graph.description,
        workflowRevision: data.workflowRevision ?? workflow?.revision,
        graph,
        execution,
        simulation: (data.simulation as DoctorSimulationContext | undefined) ?? null,
        credentials,
        recentRevisionConflicts,
      });

      res.json({ report });
    } catch (err) {
      next(err);
    }
  });

  router.post('/repair', requireWorkspaceRole(WorkspaceRole.EDITOR), async (req, res, next) => {
    try {
      const data = DoctorRepairRequestSchema.parse(req.body);
      const workspaceId = req.workspace!.workspaceId;

      const { workflow, execution, credentials, recentRevisionConflicts } =
        await loadDoctorContextFromDb({
          workspaceId,
          workflowId: data.workflowId,
          executionId: data.executionId,
        });

      const graph = extractGraph(data.graph, workflow);

      if ((workflow?.privacyMode || graph.privacyMode) && !data.allowAiWithPrivacyConsent) {
        throw new ApiError(
          403,
          'PRIVACY_MODE_AI_CONSENT_REQUIRED',
          'This workflow has Privacy Mode enabled. Explicit consent is required before sending redacted workflow structure to an external AI provider.',
        );
      }

      const report = diagnoseWorkflow({
        workflowId: workflow?.id ?? data.workflowId,
        workflowName: workflow?.name ?? graph.name,
        workflowDescription: workflow?.description ?? graph.description,
        workflowRevision: data.workflowRevision ?? workflow?.revision,
        graph,
        execution,
        simulation: (data.simulation as DoctorSimulationContext | undefined) ?? null,
        credentials,
        recentRevisionConflicts,
      });

      const redactedLogs: string[] = [];
      if (execution) {
        if (execution.errorMessage) redactedLogs.push(execution.errorMessage);
        for (const ne of execution.nodeExecutions) {
          const errObj = ne.errorJson as { message?: string } | null;
          if (errObj?.message) {
            redactedLogs.push(`[${ne.nodeKey}:${ne.nodeType}] ${errObj.message}`);
          }
        }
      }

      const apiKey = await resolveGeminiKey(workspaceId, data.credentialId);
      const proposal = await repairWorkflowWithAi({
        currentGraph: graph,
        findings: report.findings,
        redactedLogs,
        model: data.model || env.GEMINI_DEFAULT_MODEL,
        apiKey,
        timeoutMs: env.AI_REQUEST_TIMEOUT_MS,
        maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
      });

      await recordAuditLog({
        workspaceId,
        userId: req.authUser!.id,
        action: 'ai.workflow.repair_proposed',
        resourceType: 'workflow',
        resourceId: workflow?.id,
        details: redactSecrets({
          executionId: execution?.id,
          findingCount: report.findings.length,
          model: proposal.meta.model,
          diff: proposal.diff,
        }) as object,
        ipAddress: req.ip,
      });

      res.json({ report, proposal, requiresApproval: true });
    } catch (err) {
      next(err);
    }
  });

  router.post('/explain', requireWorkspaceRole(WorkspaceRole.VIEWER), async (req, res, next) => {
    try {
      const body = req.body as {
        workflowId?: string;
        graph?: unknown;
        language?: 'en' | 'hi' | 'bn';
      };
      const workspaceId = req.workspace!.workspaceId;
      const lang = body.language === 'hi' || body.language === 'bn' ? body.language : 'en';

      const workflow = body.workflowId
        ? await prisma.workflow.findFirst({
            where: { id: body.workflowId, workspaceId },
            include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
          })
        : null;

      const graph = extractGraph(body.graph, workflow);
      const explanation = explainAndEstimateWorkflow(graph, lang);

      res.json({ explanation });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

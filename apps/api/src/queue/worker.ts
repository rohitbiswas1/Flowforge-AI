import { Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  decryptSecret,
  ExecutionStatus,
  NodeExecutionStatus,
  prisma,
} from '@flowforge/database';
import type { WorkflowEdge, WorkflowNode } from '@flowforge/shared';
import { loadEnv } from '../config/env.js';
import { executeWorkflowDag } from '../engine/dag-runner.js';
import {
  consumeDefaultAiQuota,
  resolveGeminiCredentialForUser,
} from '../services/default-ai-quota.js';
import {
  detectZeroRowSilentFailure,
  diagnoseAndRepairRuntimeExecution,
} from '../services/self-healer.js';
import { executionEventBus } from './events.js';
import {
  CANCEL_CHANNEL,
  EXECUTION_QUEUE_NAME,
  reconcileExecutions,
  type ExecutionJobData,
} from './execution-queue.js';
import { createRedisConnection } from './redis.js';

let activeWorker: Worker<ExecutionJobData> | null = null;
let workerConn: Redis | null = null;
let cancelSub: Redis | null = null;
let reconcileTimer: NodeJS.Timeout | null = null;

const runningControllers = new Map<string, AbortController>();

export async function processExecutionById(
  executionId: string,
  encryptionKey: string,
): Promise<void> {
  const execution = await prisma.execution.findUnique({
    where: { id: executionId },
    include: {
      workflowVersion: true,
    },
  });

  if (!execution) return;
  if (execution.status !== ExecutionStatus.QUEUED) {
    // Already cancelled, running, or completed (idempotent guard)
    return;
  }

  const controller = new AbortController();
  runningControllers.set(executionId, controller);

  await prisma.execution.update({
    where: { id: executionId },
    data: { status: ExecutionStatus.RUNNING, startedAt: new Date() },
  });

  const graph = (execution.workflowVersion.graphJson ?? { nodes: [], edges: [] }) as {
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
  };
  const initialInput =
    execution.metadata && typeof execution.metadata === 'object'
      ? (execution.metadata as Record<string, unknown>).input
      : undefined;

  try {
    const runAttempt = async (nodesToRun: WorkflowNode[], edgesToRun: WorkflowEdge[]) => {
      const runtimeEnv = loadEnv();
      const actingUserId = execution.triggeredById ?? execution.workflowVersion.createdById;

      return executeWorkflowDag({
        executionId: execution.id,
        workflowId: execution.workflowId,
        workspaceId: execution.workspaceId,
        triggerType: execution.triggerType,
        nodes: nodesToRun,
        edges: edgesToRun,
        initialInput,
        signal: controller.signal,
        resolveGeminiKey: async (credentialId?: string) => {
          const resolved = await resolveGeminiCredentialForUser({
            workspaceId: execution.workspaceId,
            credentialId,
            env: {
              ENCRYPTION_KEY: encryptionKey,
              GEMINI_DEFAULT_API_KEY: runtimeEnv.GEMINI_DEFAULT_API_KEY,
            },
          });
          if (resolved.source === 'default_server') {
            await consumeDefaultAiQuota({
              userId: actingUserId,
              kind: 'node_run',
            });
          }
          return { apiKey: resolved.apiKey, source: resolved.source };
        },
        getCredential: async (credentialId) => {
          const cred = await prisma.credential.findFirst({
            where: { id: credentialId, workspaceId: execution.workspaceId },
          });
          if (!cred) {
            throw new Error('Referenced credential not found in this workspace.');
          }
          return decryptSecret(
            {
              encryptedData: cred.encryptedData,
              iv: cred.iv,
              authTag: cred.authTag,
            },
            encryptionKey,
          );
        },
        onEvent: async (event) => {
          await executionEventBus.publish(event);
        },
        onNodePersist: async (record) => {
          await prisma.nodeExecution.upsert({
            where: {
              executionId_nodeKey: {
                executionId: execution.id,
                nodeKey: record.nodeKey,
              },
            },
            update: {
              status: record.status as NodeExecutionStatus,
              attempt: record.attempt,
              finishedAt: record.finishedAt ?? null,
              durationMs: record.durationMs ?? null,
              inputJson: (record.inputJson ?? undefined) as object | undefined,
              outputJson: (record.outputJson ?? undefined) as object | undefined,
              errorJson: (record.errorJson ?? undefined) as object | undefined,
              logsJson: (record.logsJson ?? undefined) as object | undefined,
            },
            create: {
              executionId: execution.id,
              nodeKey: record.nodeKey,
              nodeType: record.nodeType,
              status: record.status as NodeExecutionStatus,
              attempt: record.attempt,
              startedAt: record.startedAt,
              finishedAt: record.finishedAt ?? null,
              durationMs: record.durationMs ?? null,
              inputJson: (record.inputJson ?? undefined) as object | undefined,
              outputJson: (record.outputJson ?? undefined) as object | undefined,
              errorJson: (record.errorJson ?? undefined) as object | undefined,
              logsJson: (record.logsJson ?? undefined) as object | undefined,
            },
          });
        },
      });
    };

    let activeNodes = graph.nodes ?? [];
    let activeEdges = graph.edges ?? [];
    let result = await runAttempt(activeNodes, activeEdges);
    let runtimeSelfHealing: Record<string, unknown> | undefined;

    const diag = diagnoseAndRepairRuntimeExecution({
      graph: { name: 'Workflow', nodes: activeNodes, edges: activeEdges },
      status: result.status,
      errorMessage: result.errorMessage,
      nodeResults: result.results,
    });

    if (diag.isAuthFailure && diag.authErrorMessage) {
      result = {
        ...result,
        status: 'FAILED',
        errorMessage: diag.authErrorMessage,
      };
    } else if (diag.shouldRetry) {
      activeNodes = diag.healed.graph.nodes;
      activeEdges = diag.healed.graph.edges;
      runtimeSelfHealing = {
        healed: true,
        fixCount: diag.healed.fixCount,
        summary: diag.healed.summary,
        fixes: diag.healed.fixes,
      };

      try {
        const nextVerNum = execution.workflowVersion.version + 1;
        const repairedGraphPayload = {
          name: 'Auto-repaired workflow',
          nodes: activeNodes,
          edges: activeEdges,
        };
        const newVer = await prisma.workflowVersion.create({
          data: {
            workflowId: execution.workflowId,
            version: nextVerNum,
            changelog: `Runtime self-heal: ${diag.healed.summary}`,
            createdById: execution.triggeredById ?? execution.workflowVersion.createdById,
            graphJson: repairedGraphPayload as object,
          },
        });
        await prisma.workflow.update({
          where: { id: execution.workflowId },
          data: {
            draftGraphJson: repairedGraphPayload as object,
            currentVersionId: newVer.id,
            revision: { increment: 1 },
          },
        });
      } catch {
        // Non-fatal if snapshot persistence fails; still retry execution
      }

      result = await runAttempt(activeNodes, activeEdges);
      const retryDiag = diagnoseAndRepairRuntimeExecution({
        graph: { name: 'Workflow', nodes: activeNodes, edges: activeEdges },
        status: result.status,
        errorMessage: result.errorMessage,
        nodeResults: result.results,
      });
      if (retryDiag.isAuthFailure && retryDiag.authErrorMessage) {
        result = {
          ...result,
          status: 'FAILED',
          errorMessage: retryDiag.authErrorMessage,
        };
      }
    }

    if (result.status === 'SUCCESS') {
      const zeroCheck = detectZeroRowSilentFailure(
        { name: 'Workflow', nodes: activeNodes, edges: activeEdges },
        result.results,
      );
      if (zeroCheck.failed) {
        result = {
          ...result,
          status: 'FAILED',
          errorMessage: `Workflow produced 0 written rows in "${zeroCheck.appendNodeLabel ?? 'Google Sheets'}" despite ${zeroCheck.upstreamCount} upstream record(s).`,
        };
      }
    }

    const existingMeta =
      execution.metadata && typeof execution.metadata === 'object'
        ? (execution.metadata as Record<string, unknown>)
        : {};

    await prisma.execution.update({
      where: { id: execution.id },
      data: {
        status: result.status as ExecutionStatus,
        finishedAt: new Date(result.finishedAt),
        durationMs: result.durationMs,
        errorMessage: result.errorMessage ?? null,
        resultJson: result.results as object,
        ...(runtimeSelfHealing
          ? {
              metadata: {
                ...existingMeta,
                selfHealing: runtimeSelfHealing,
              } as object,
            }
          : {}),
      },
    });

    if (result.status === 'FAILED' || result.status === 'TIMED_OUT') {
      try {
        const ws = await prisma.workspace.findUnique({
          where: { id: execution.workspaceId },
          select: { settings: true },
        });
        const settings = (ws?.settings && typeof ws.settings === 'object'
          ? (ws.settings as Record<string, unknown>)
          : {});
        if (settings.failureNotificationsEnabled !== false) {
          await prisma.notification.create({
            data: {
              workspaceId: execution.workspaceId,
              workflowId: execution.workflowId,
              executionId: execution.id,
              type: 'EXECUTION_FAILED',
              severity: result.status === 'TIMED_OUT' ? 'critical' : 'error',
              title: `Execution ${result.status.toLowerCase()}`,
              message: result.errorMessage ?? 'Workflow execution failed.',
            },
          });
        }
      } catch {
        // Never fail execution cleanup if notification creation fails
      }
    }
  } finally {
    runningControllers.delete(executionId);
  }
}

export function startExecutionWorker(encryptionKey: string): Worker<ExecutionJobData> {
  if (activeWorker) {
    return activeWorker;
  }

  workerConn = createRedisConnection('bullmq-worker');
  cancelSub = createRedisConnection('cancel-sub');

  cancelSub.on('message', (channel, message) => {
    if (channel === CANCEL_CHANNEL) {
      runningControllers.get(message)?.abort(new Error('CANCELLED'));
    }
  });
  cancelSub.subscribe(CANCEL_CHANNEL).catch(() => {});

  const concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY) || 2);

  activeWorker = new Worker<ExecutionJobData>(
    EXECUTION_QUEUE_NAME,
    async (job: Job<ExecutionJobData>) => {
      await processExecutionById(job.data.executionId, encryptionKey);
    },
    {
      connection: workerConn,
      concurrency,
      stalledInterval: 30000,
    },
  );

  activeWorker.on('failed', (job, err) => {
    console.error(`[flowforge-worker] job ${job?.id} failed:`, err.message);
  });

  // Initial reconciliation + 60s periodic outbox check
  reconcileExecutions().catch(() => {});
  reconcileTimer = setInterval(() => {
    reconcileExecutions().catch(() => {});
  }, 60000);

  console.log(`[flowforge-worker] started (concurrency=${concurrency})`);
  return activeWorker;
}

export async function stopExecutionWorker(): Promise<void> {
  if (reconcileTimer) {
    clearInterval(reconcileTimer);
    reconcileTimer = null;
  }
  for (const ctrl of runningControllers.values()) {
    ctrl.abort(new Error('WORKER_SHUTDOWN'));
  }
  await activeWorker?.close();
  cancelSub?.disconnect();
  workerConn?.disconnect();
  activeWorker = null;
  cancelSub = null;
  workerConn = null;
}

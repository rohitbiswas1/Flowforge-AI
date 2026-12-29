import crypto from 'node:crypto';
import {
  validateWorkflowGraph,
  type WorkflowEdge,
  type WorkflowNode,
} from '@flowforge/shared';
import { getNodeExecutor, PermanentNodeError } from './executors.js';
import { redactSecrets, truncatePayload } from './redact.js';
import {
  DEFAULT_EXECUTION_LIMITS,
  type ExecutionEvent,
  type ExecutionLimits,
  type NodeExecState,
  type NodeLogEntry,
  type WorkflowExecState,
} from './types.js';

export interface DagRunOptions {
  executionId: string;
  workflowId: string;
  workspaceId: string;
  triggerType: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  initialInput?: unknown;
  limits?: Partial<ExecutionLimits>;
  signal?: AbortSignal;
  getCredential?: (credentialId: string) => Promise<string>;
  resolveGeminiKey?: (credentialId?: string) => Promise<{ apiKey: string; source: 'user' | 'default_server' }>;
  onEvent?: (event: ExecutionEvent) => void | Promise<void>;
  onNodePersist?: (record: {
    nodeKey: string;
    nodeType: string;
    status: NodeExecState;
    attempt: number;
    startedAt: Date;
    finishedAt?: Date;
    durationMs?: number;
    inputJson?: unknown;
    outputJson?: unknown;
    errorJson?: unknown;
    logsJson?: NodeLogEntry[];
  }) => Promise<void>;
}

export interface DagRunResult {
  status: WorkflowExecState;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  errorMessage?: string;
  results: Record<string, unknown>;
  nodeStates: Record<string, NodeExecState>;
  nodeOutputs: Record<string, unknown>;
}

const TERMINAL_WORKFLOW_STATES = new Set<WorkflowExecState>([
  'SUCCESS',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
]);

export function assertValidWorkflowTransition(from: WorkflowExecState, to: WorkflowExecState): void {
  if (TERMINAL_WORKFLOW_STATES.has(from)) {
    throw new Error(`Invalid workflow state transition from terminal state ${from} -> ${to}`);
  }
  if (from === 'QUEUED' && to !== 'RUNNING' && to !== 'CANCELLED') {
    throw new Error(`Invalid workflow state transition ${from} -> ${to}`);
  }
}

export async function executeWorkflowDag(options: DagRunOptions): Promise<DagRunResult> {
  const limits: ExecutionLimits = { ...DEFAULT_EXECUTION_LIMITS, ...options.limits };
  const startedAt = new Date();
  const startedAtIso = startedAt.toISOString();

  const validation = validateWorkflowGraph(options.nodes, options.edges);
  if (!validation.valid) {
    const firstErr = validation.issues.find((i) => i.severity === 'error');
    const finishedAt = new Date();
    return {
      status: 'FAILED',
      startedAt: startedAtIso,
      finishedAt: finishedAt.toISOString(),
      durationMs: finishedAt.getTime() - startedAt.getTime(),
      errorMessage: firstErr?.message ?? 'Invalid workflow graph',
      results: {},
      nodeStates: {},
      nodeOutputs: {},
    };
  }

  const workflowController = new AbortController();
  const workflowTimeout = setTimeout(
    () => workflowController.abort(new Error('WORKFLOW_TIMEOUT')),
    limits.maxWorkflowDurationMs,
  );
  const onExternalAbort = () => workflowController.abort(new Error('CANCELLED'));
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const secretValues: string[] = [];
  const getCredential = async (credentialId: string): Promise<string> => {
    if (!options.getCredential) {
      throw new PermanentNodeError('Credential resolver unavailable.');
    }
    const secret = await options.getCredential(credentialId);
    if (secret) secretValues.push(secret);
    return secret;
  };

  const emit = async (
    type: ExecutionEvent['type'],
    extra: Partial<ExecutionEvent> = {},
  ): Promise<void> => {
    if (!options.onEvent) return;
    await options.onEvent({
      id: crypto.randomUUID(),
      executionId: options.executionId,
      workflowId: options.workflowId,
      workspaceId: options.workspaceId,
      type,
      timestamp: new Date().toISOString(),
      ...extra,
    });
  };

  const nodeMap = new Map(options.nodes.map((n) => [n.id, n]));
  const incomingEdges = new Map<string, WorkflowEdge[]>();
  const outgoingEdges = new Map<string, WorkflowEdge[]>();
  for (const n of options.nodes) {
    incomingEdges.set(n.id, []);
    outgoingEdges.set(n.id, []);
  }
  for (const e of options.edges) {
    incomingEdges.get(e.target)?.push(e);
    outgoingEdges.get(e.source)?.push(e);
  }

  // Edge state: undefined = unresolved, { active: true, data } = active, { active: false } = skipped
  const edgeResolution = new Map<string, { active: boolean; data?: unknown }>();
  const nodeStates: Record<string, NodeExecState> = {};
  const nodeOutputs: Record<string, unknown> = {};
  const savedResults: Record<string, unknown> = {};
  const unresolvedNodes = new Set(options.nodes.map((n) => n.id));
  for (const n of options.nodes) {
    nodeStates[n.id] = 'PENDING';
  }

  await emit('execution.started', { status: 'RUNNING' });

  let workflowError: string | undefined;
  let finalStatus: WorkflowExecState = 'SUCCESS';

  try {
    while (unresolvedNodes.size > 0) {
      if (workflowController.signal.aborted) {
        const reason = (workflowController.signal.reason as Error | undefined)?.message;
        finalStatus = reason === 'WORKFLOW_TIMEOUT' ? 'TIMED_OUT' : 'CANCELLED';
        workflowError =
          finalStatus === 'TIMED_OUT'
            ? `Workflow exceeded max duration (${limits.maxWorkflowDurationMs} ms)`
            : 'Execution cancelled';
        break;
      }

      // 1. Identify nodes whose incoming edges are all resolved
      const readyToSkip: string[] = [];
      const readyToRun: string[] = [];

      for (const nodeId of unresolvedNodes) {
        const inEdges = incomingEdges.get(nodeId) ?? [];
        const allResolved = inEdges.every((e) => edgeResolution.has(e.id));
        if (!allResolved) continue;

        if (inEdges.length > 0 && inEdges.every((e) => !edgeResolution.get(e.id)!.active)) {
          readyToSkip.push(nodeId);
        } else {
          readyToRun.push(nodeId);
        }
      }

      // 2. Mark skipped branches immediately so downstream merges unblock
      for (const nodeId of readyToSkip) {
        const node = nodeMap.get(nodeId)!;
        unresolvedNodes.delete(nodeId);
        nodeStates[nodeId] = 'SKIPPED';
        for (const outEdge of outgoingEdges.get(nodeId) ?? []) {
          edgeResolution.set(outEdge.id, { active: false });
        }
        await options.onNodePersist?.({
          nodeKey: node.id,
          nodeType: node.type,
          status: 'SKIPPED',
          attempt: 1,
          startedAt: new Date(),
          finishedAt: new Date(),
          durationMs: 0,
        });
        await emit('node.skipped', { nodeKey: node.id, nodeType: node.type, status: 'SKIPPED' });
      }

      if (readyToRun.length === 0) {
        if (readyToSkip.length === 0) {
          // No progress possible
          break;
        }
        continue;
      }

      // 3. Execute ready batch up to maxNodeConcurrency
      const batch = readyToRun.slice(0, limits.maxNodeConcurrency);
      await Promise.all(
        batch.map(async (nodeId) => {
          unresolvedNodes.delete(nodeId);
          const node = nodeMap.get(nodeId)!;
          const inEdges = incomingEdges.get(nodeId) ?? [];

          let nodeInput: unknown = options.initialInput;
          const activeIn = inEdges.filter((e) => edgeResolution.get(e.id)?.active);
          if (activeIn.length === 1) {
            nodeInput = edgeResolution.get(activeIn[0]!.id)!.data;
          } else if (activeIn.length > 1) {
            const merged: Record<string, unknown> = {};
            for (const e of activeIn) {
              merged[e.source] = edgeResolution.get(e.id)!.data;
            }
            nodeInput = merged;
          }

          const executor = getNodeExecutor(node.type);
          if (!executor) {
            throw new PermanentNodeError(`No executor registered for node type "${node.type}"`);
          }

          const maxRetries = Math.min(
            Number((node.config as Record<string, unknown>)?.retries ?? 0),
            limits.maxRetryAttempts,
          );

          const nodeStartedAt = new Date();
          const logs: NodeLogEntry[] = [];
          let attempt = 0;
          let succeeded = false;

          while (attempt <= maxRetries && !succeeded) {
            attempt++;
            nodeStates[nodeId] = attempt > 1 ? 'RETRYING' : 'RUNNING';
            await emit(attempt > 1 ? 'node.retrying' : 'node.started', {
              nodeKey: node.id,
              nodeType: node.type,
              status: nodeStates[nodeId],
              attempt,
            });
            await options.onNodePersist?.({
              nodeKey: node.id,
              nodeType: node.type,
              status: nodeStates[nodeId]!,
              attempt,
              startedAt: nodeStartedAt,
              inputJson: truncatePayload(redactSecrets(nodeInput, secretValues)),
            });

            const nodeController = new AbortController();
            const nodeTimer = setTimeout(
              () => nodeController.abort(new Error('NODE_TIMEOUT')),
              limits.maxNodeDurationMs,
            );
            const onWfAbort = () => nodeController.abort(workflowController.signal.reason);
            workflowController.signal.addEventListener('abort', onWfAbort, { once: true });

            try {
              const result = await executor({
                node,
                input: nodeInput,
                context: {
                  executionId: options.executionId,
                  workflowId: options.workflowId,
                  workspaceId: options.workspaceId,
                  workflowStartedAt: startedAtIso,
                  triggerType: options.triggerType,
                  signal: nodeController.signal,
                  limits,
                  nodeOutputs,
                  getCredential,
                  resolveGeminiKey: options.resolveGeminiKey
                    ? async (credentialId?: string) => {
                        const res = await options.resolveGeminiKey!(credentialId);
                        if (res.apiKey) secretValues.push(res.apiKey);
                        return res;
                      }
                    : undefined,
                  log: (level, message) => {
                    logs.push({
                      level,
                      message: String(redactSecrets(message, secretValues)),
                      timestamp: new Date().toISOString(),
                    });
                  },
                  saveResult: (name, data) => {
                    savedResults[name] = data;
                  },
                },
              });

              const finishedAt = new Date();
              const durationMs = finishedAt.getTime() - nodeStartedAt.getTime();
              nodeStates[nodeId] = 'SUCCESS';
              nodeOutputs[nodeId] = result.output;
              succeeded = true;

              const activePorts = new Set(result.activeOutputPorts ?? ['out']);
              for (const outEdge of outgoingEdges.get(nodeId) ?? []) {
                const handle = outEdge.sourceHandle ?? 'out';
                if (activePorts.has(handle)) {
                  edgeResolution.set(outEdge.id, { active: true, data: result.output });
                } else {
                  edgeResolution.set(outEdge.id, { active: false });
                }
              }

              await options.onNodePersist?.({
                nodeKey: node.id,
                nodeType: node.type,
                status: 'SUCCESS',
                attempt,
                startedAt: nodeStartedAt,
                finishedAt,
                durationMs,
                inputJson: truncatePayload(redactSecrets(nodeInput, secretValues)),
                outputJson: truncatePayload(redactSecrets(result.output, secretValues)),
                logsJson: logs,
              });

              await emit('node.completed', {
                nodeKey: node.id,
                nodeType: node.type,
                status: 'SUCCESS',
                attempt,
                durationMs,
                data: truncatePayload(redactSecrets(result.output, secretValues), 8192),
              });
            } catch (err) {
              const errMsg = (err as Error).message || 'Node execution failed';
              const isPermanent =
                err instanceof PermanentNodeError || workflowController.signal.aborted;

              if (!isPermanent && attempt <= maxRetries) {
                const backoffMs = Math.min(250 * 2 ** (attempt - 1) + Math.random() * 100, 10000);
                await new Promise((r) => setTimeout(r, backoffMs));
                continue;
              }

              const finishedAt = new Date();
              const durationMs = finishedAt.getTime() - nodeStartedAt.getTime();
              const nodeStatus: NodeExecState = workflowController.signal.aborted
                ? (workflowController.signal.reason as Error)?.message === 'WORKFLOW_TIMEOUT'
                  ? 'TIMED_OUT'
                  : 'CANCELLED'
                : (nodeController.signal.reason as Error)?.message === 'NODE_TIMEOUT'
                  ? 'TIMED_OUT'
                  : 'FAILED';

              nodeStates[nodeId] = nodeStatus;
              for (const outEdge of outgoingEdges.get(nodeId) ?? []) {
                edgeResolution.set(outEdge.id, { active: false });
              }

              await options.onNodePersist?.({
                nodeKey: node.id,
                nodeType: node.type,
                status: nodeStatus,
                attempt,
                startedAt: nodeStartedAt,
                finishedAt,
                durationMs,
                inputJson: truncatePayload(redactSecrets(nodeInput, secretValues)),
                errorJson: { message: String(redactSecrets(errMsg, secretValues)) },
                logsJson: logs,
              });

              await emit('node.failed', {
                nodeKey: node.id,
                nodeType: node.type,
                status: nodeStatus,
                attempt,
                durationMs,
                message: String(redactSecrets(errMsg, secretValues)),
              });

              finalStatus =
                nodeStatus === 'CANCELLED'
                  ? 'CANCELLED'
                  : nodeStatus === 'TIMED_OUT'
                    ? 'TIMED_OUT'
                    : 'FAILED';
              workflowError = errMsg;
              throw err;
            } finally {
              clearTimeout(nodeTimer);
              workflowController.signal.removeEventListener('abort', onWfAbort);
            }
          }
        }),
      );
    }
  } catch (err) {
    if (finalStatus === 'SUCCESS') {
      finalStatus = 'FAILED';
      workflowError = (err as Error).message;
    }
  } finally {
    clearTimeout(workflowTimeout);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }

  // Mark any remaining PENDING nodes as CANCELLED or SKIPPED if workflow ended early
  for (const nodeId of unresolvedNodes) {
    nodeStates[nodeId] = finalStatus === 'CANCELLED' ? 'CANCELLED' : 'SKIPPED';
  }

  const finishedAt = new Date();
  const durationMs = finishedAt.getTime() - startedAt.getTime();

  const endEventType =
    finalStatus === 'SUCCESS'
      ? 'execution.completed'
      : finalStatus === 'CANCELLED'
        ? 'execution.cancelled'
        : finalStatus === 'TIMED_OUT'
          ? 'execution.timed_out'
          : 'execution.failed';

  await emit(endEventType, {
    status: finalStatus,
    durationMs,
    message: workflowError ? String(redactSecrets(workflowError, secretValues)) : undefined,
  });

  return {
    status: finalStatus,
    startedAt: startedAtIso,
    finishedAt: finishedAt.toISOString(),
    durationMs,
    errorMessage: workflowError ? String(redactSecrets(workflowError, secretValues)) : undefined,
    results: savedResults,
    nodeStates,
    nodeOutputs: redactSecrets(nodeOutputs, secretValues) as Record<string, unknown>,
  };
}

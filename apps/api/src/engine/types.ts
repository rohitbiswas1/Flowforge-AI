import type { WorkflowNode } from '@flowforge/shared';

export type WorkflowExecState =
  | 'QUEUED'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'CANCELLED'
  | 'TIMED_OUT';

export type NodeExecState =
  | 'PENDING'
  | 'RUNNING'
  | 'SUCCESS'
  | 'FAILED'
  | 'SKIPPED'
  | 'RETRYING'
  | 'CANCELLED'
  | 'TIMED_OUT';

export type ExecutionEventType =
  | 'execution.queued'
  | 'execution.started'
  | 'node.started'
  | 'node.completed'
  | 'node.failed'
  | 'node.retrying'
  | 'node.skipped'
  | 'execution.completed'
  | 'execution.failed'
  | 'execution.cancelled'
  | 'execution.timed_out';

export interface ExecutionEvent {
  id: string;
  executionId: string;
  workflowId: string;
  workspaceId: string;
  type: ExecutionEventType;
  timestamp: string;
  nodeKey?: string;
  nodeType?: string;
  status?: string;
  attempt?: number;
  durationMs?: number;
  message?: string;
  data?: unknown;
}

export interface ExecutionLimits {
  maxWorkflowDurationMs: number;
  maxNodeDurationMs: number;
  maxNodeConcurrency: number;
  maxPayloadBytes: number;
  maxHttpResponseBytes: number;
  maxLogBytes: number;
  maxRetryAttempts: number;
  maxDelaySeconds: number;
}

export const DEFAULT_EXECUTION_LIMITS: ExecutionLimits = {
  maxWorkflowDurationMs: 5 * 60 * 1000,
  maxNodeDurationMs: 30 * 1000,
  maxNodeConcurrency: 4,
  maxPayloadBytes: 512 * 1024,
  maxHttpResponseBytes: 1024 * 1024,
  maxLogBytes: 32 * 1024,
  maxRetryAttempts: 5,
  maxDelaySeconds: 86400,
};

export interface NodeLogEntry {
  level: 'info' | 'warn' | 'debug';
  message: string;
  timestamp: string;
}

export interface NodeExecutionContext {
  executionId: string;
  workflowId: string;
  workspaceId: string;
  workflowStartedAt: string;
  triggerType: string;
  signal: AbortSignal;
  limits: ExecutionLimits;
  nodeOutputs: Record<string, unknown>;
  getCredential: (credentialId: string) => Promise<string>;
  resolveGeminiKey?: (credentialId?: string) => Promise<{ apiKey: string; source: 'user' | 'default_server' }>;
  log: (level: 'info' | 'warn' | 'debug', message: string) => void;
  saveResult?: (name: string, data: unknown) => void;
}

export interface NodeExecutorResult {
  output: unknown;
  activeOutputPorts?: string[];
  metadata?: Record<string, unknown>;
  logs?: NodeLogEntry[];
}

export type NodeExecutor = (args: {
  node: WorkflowNode;
  input: unknown;
  context: NodeExecutionContext;
}) => Promise<NodeExecutorResult>;

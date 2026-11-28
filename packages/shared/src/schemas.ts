import { z } from 'zod';

export const NodeCategorySchema = z.enum(['trigger', 'action', 'logic', 'output']);
export type NodeCategory = z.infer<typeof NodeCategorySchema>;

export const ExecutionStatusSchema = z.enum([
  'QUEUED',
  'RUNNING',
  'SUCCESS',
  'FAILED',
  'CANCELLED',
  'TIMED_OUT',
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const NodeExecutionStatusSchema = z.enum([
  'PENDING',
  'RUNNING',
  'SUCCESS',
  'FAILED',
  'SKIPPED',
  'RETRYING',
  'CANCELLED',
  'TIMED_OUT',
]);
export type NodeExecutionStatus = z.infer<typeof NodeExecutionStatusSchema>;

export const WorkflowNodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  category: NodeCategorySchema,
  label: z.string().min(1).max(120),
  position: z.object({
    x: z.number(),
    y: z.number(),
  }),
  config: z.record(z.unknown()).default({}),
  credentialId: z.string().optional(),
});
export type WorkflowNode = z.infer<typeof WorkflowNodeSchema>;

export const WorkflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().optional(),
  targetHandle: z.string().optional(),
});
export type WorkflowEdge = z.infer<typeof WorkflowEdgeSchema>;

export const WorkflowGraphSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1).max(160),
  description: z.string().max(1000).optional(),
  nodes: z.array(WorkflowNodeSchema),
  edges: z.array(WorkflowEdgeSchema),
  privacyMode: z.boolean().default(false),
});
export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>;

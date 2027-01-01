import { z } from 'zod';
import { WorkflowEdgeSchema, WorkflowGraphSchema, type WorkflowEdge, type WorkflowNode } from './schemas.js';
import { getNodeDefinition } from './nodes.js';

export const AiLanguageSchema = z.enum(['auto', 'en', 'hi', 'bn']);
export type AiLanguage = z.infer<typeof AiLanguageSchema>;

export const AiGenerateRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(
      1,
      'Please describe the workflow you want to build (for example: "Every morning, fetch open GitHub issues and save them to Google Sheets.").',
    )
    .max(2000, 'Prompt must be at most 2000 characters.'),
  language: AiLanguageSchema.default('auto'),
  model: z.string().trim().min(1).max(100).optional(),
  credentialId: z.string().uuid().optional(),
  timezone: z.string().trim().min(1).max(64).optional(),
});
export type AiGenerateRequest = z.infer<typeof AiGenerateRequestSchema>;

export const AiEditRequestSchema = z.object({
  instruction: z
    .string()
    .trim()
    .min(1, 'Please describe the change you want to make to this workflow.')
    .max(2000, 'Instruction must be at most 2000 characters.'),
  currentGraph: WorkflowGraphSchema,
  language: AiLanguageSchema.default('auto'),
  model: z.string().trim().min(1).max(100).optional(),
  credentialId: z.string().uuid().optional(),
});
export type AiEditRequest = z.infer<typeof AiEditRequestSchema>;

export const AiProposedNodeSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  config: z.record(z.unknown()).default({}),
  explanation: z.string().max(400).default(''),
});

export const AiModelOutputSchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(1000).default(''),
  detectedLanguage: z.enum(['en', 'hi', 'bn']).default('en'),
  nodes: z.array(AiProposedNodeSchema).min(1).max(100),
  edges: z.array(WorkflowEdgeSchema).max(200),
  requiredCredentials: z
    .array(
      z.object({
        nodeId: z.string(),
        provider: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  missingParameters: z
    .array(
      z.object({
        nodeId: z.string(),
        field: z.string(),
        reason: z.string(),
      }),
    )
    .default([]),
  clarificationQuestions: z.array(z.string()).default([]),
  warnings: z.array(z.string()).default([]),
  assumptions: z.array(z.string()).default([]),
  explanation: z.string().default(''),
  unsupportedRequests: z
    .array(
      z.object({
        requested: z.string(),
        alternative: z.string(),
      }),
    )
    .default([]),
  changeSummary: z.array(z.string()).default([]),
});
export type AiModelOutput = z.infer<typeof AiModelOutputSchema>;

export function detectPromptLanguage(text: string): 'en' | 'hi' | 'bn' {
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/[\u0900-\u0963\u0966-\u097F]/.test(text)) return 'hi';
  return 'en';
}

/**
 * Lightweight O(V + E) layered DAG auto-layout algorithm.
 * Assigns x by topological depth (longest path from roots) and y by order within each layer.
 */
export function layoutWorkflowDag(
  nodes: Array<Omit<WorkflowNode, 'position'> & { position?: { x: number; y: number } }>,
  edges: WorkflowEdge[],
): WorkflowNode[] {
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const layer = new Map<string, number>();

  for (const n of nodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
    layer.set(n.id, 0);
  }

  for (const e of edges) {
    if (!adj.has(e.source) || !inDegree.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLayer = layer.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      layer.set(next, Math.max(layer.get(next) ?? 0, currLayer + 1));
      const deg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }

  const layerCounts = new Map<number, number>();
  return nodes.map((n) => {
    const def = getNodeDefinition(n.type);
    const l = layer.get(n.id) ?? 0;
    const row = layerCounts.get(l) ?? 0;
    layerCounts.set(l, row + 1);

    return {
      id: n.id,
      type: n.type,
      category: def?.category ?? n.category,
      label: n.label,
      position: {
        x: 80 + l * 300,
        y: 100 + row * 150,
      },
      config: n.config ?? {},
      ...(n.credentialId ? { credentialId: n.credentialId } : {}),
    };
  });
}

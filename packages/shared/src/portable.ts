import { z } from 'zod';
import { WorkflowEdgeSchema, WorkflowNodeSchema } from './schemas.js';

export const PORTABLE_MAX_NODES = 500;
export const PORTABLE_MAX_EDGES = 1000;
export const PORTABLE_MAX_BYTES = 1024 * 1024; // 1 MB

export const PortableViewportSchema = z.object({
  x: z.number(),
  y: z.number(),
  zoom: z.number().min(0.1).max(4),
});

export const PortableWorkflowSchema = z.object({
  formatVersion: z.literal('1.0'),
  name: z.string().trim().min(1).max(160),
  description: z.string().max(1000).optional(),
  privacyMode: z.boolean().default(false),
  nodes: z.array(WorkflowNodeSchema).max(PORTABLE_MAX_NODES),
  edges: z.array(WorkflowEdgeSchema).max(PORTABLE_MAX_EDGES),
  viewport: PortableViewportSchema.optional(),
});

export type PortableWorkflow = z.infer<typeof PortableWorkflowSchema>;

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function sanitizeJsonValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonValue(item)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      clean[k] = sanitizeJsonValue(v);
    }
    return clean as T;
  }
  return value;
}

export function exportWorkflowToPortable(input: {
  name: string;
  description?: string | null;
  privacyMode?: boolean;
  nodes: z.infer<typeof WorkflowNodeSchema>[];
  edges: z.infer<typeof WorkflowEdgeSchema>[];
  viewport?: z.infer<typeof PortableViewportSchema>;
}): PortableWorkflow {
  return {
    formatVersion: '1.0',
    name: input.name,
    ...(input.description ? { description: input.description } : {}),
    privacyMode: Boolean(input.privacyMode),
    // Strip credentialId references on export so workspace secrets are never leaked
    nodes: input.nodes.map((n) => ({
      id: n.id,
      type: n.type,
      category: n.category,
      label: n.label,
      position: { x: n.position.x, y: n.position.y },
      config: sanitizeJsonValue(n.config ?? {}),
    })),
    edges: input.edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      ...(e.sourceHandle ? { sourceHandle: e.sourceHandle } : {}),
      ...(e.targetHandle ? { targetHandle: e.targetHandle } : {}),
    })),
    ...(input.viewport ? { viewport: input.viewport } : {}),
  };
}

export function parsePortableWorkflow(
  rawText: string,
): { success: true; data: PortableWorkflow } | { success: false; errors: string[] } {
  if (Buffer.byteLength(rawText, 'utf8') > PORTABLE_MAX_BYTES) {
    return { success: false, errors: ['Imported file exceeds the 1 MB size limit.'] };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return { success: false, errors: ['Invalid JSON syntax.'] };
  }

  const sanitized = sanitizeJsonValue(parsedJson);
  const result = PortableWorkflowSchema.safeParse(sanitized);
  if (!result.success) {
    return {
      success: false,
      errors: result.error.errors.map((e) => `${e.path.join('.') || 'root'}: ${e.message}`),
    };
  }

  return { success: true, data: result.data };
}

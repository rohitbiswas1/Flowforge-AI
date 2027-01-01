import { z } from 'zod';

export const DiagnosticSeveritySchema = z.enum(['critical', 'error', 'warning', 'info']);
export type DiagnosticSeverity = z.infer<typeof DiagnosticSeveritySchema>;

export const DiagnosticCategorySchema = z.enum([
  'config',
  'mapping',
  'credentials',
  'ai',
  'sheets',
  'data',
  'runtime',
  'network',
]);
export type DiagnosticCategory = z.infer<typeof DiagnosticCategorySchema>;

export interface DoctorCredentialFix {
  nodeId: string;
  provider: string;
  options: Array<{
    id: string;
    name: string;
    healthStatus: string;
  }>;
}

export interface DiagnosticFinding {
  id: string;
  code: string;
  severity: DiagnosticSeverity;
  category: DiagnosticCategory;
  affectedNodeId?: string;
  affectedNodeLabel?: string;
  expectedCount?: number;
  actualCount?: number;
  rootCause: string;
  evidence: string;
  recommendedSolution: string;
  autoFixAvailable: boolean;
  credentialFix?: DoctorCredentialFix;
}

export interface WorkflowDiagnosticReport {
  workflowId?: string;
  executionId?: string;
  workflowRevision?: number;
  analyzedAt: string;
  healthScore: number; // 0-100
  status: 'healthy' | 'warnings' | 'unhealthy';
  summary: {
    critical: number;
    error: number;
    warning: number;
    info: number;
  };
  findings: DiagnosticFinding[];
}

export const DiagnoseRequestSchema = z.object({
  workflowId: z.string().uuid().optional(),
  executionId: z.string().uuid().optional(),
  workflowRevision: z.number().int().min(1).optional(),
  graph: z.unknown().optional(),
  simulation: z.unknown().optional(),
});

export const DoctorRepairRequestSchema = z.object({
  workflowId: z.string().uuid().optional(),
  executionId: z.string().uuid().optional(),
  workflowRevision: z.number().int().min(1).optional(),
  graph: z.unknown().optional(),
  simulation: z.unknown().optional(),
  model: z.string().trim().min(1).max(100).optional(),
  credentialId: z.string().uuid().optional(),
  allowAiWithPrivacyConsent: z.boolean().default(false),
});

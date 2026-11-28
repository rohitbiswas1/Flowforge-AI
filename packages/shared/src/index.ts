import { z } from 'zod';

export const NodeCategorySchema = z.enum(['trigger', 'action', 'logic', 'output']);
export type NodeCategory = z.infer<typeof NodeCategorySchema>;

export const ExecutionStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
  'cancelled',
  'skipped',
]);
export type ExecutionStatus = z.infer<typeof ExecutionStatusSchema>;

export const WorkflowStatusSchema = z.enum(['DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED']);
export type WorkflowStatus = z.infer<typeof WorkflowStatusSchema>;

export const WorkspaceRoleSchema = z.enum(['OWNER', 'ADMIN', 'EDITOR', 'VIEWER']);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const IntegrationStatusSchema = z.enum([
  'CONNECTED',
  'NOT_CONNECTED',
  'COMING_SOON',
  'CONFIGURATION_REQUIRED',
]);
export type IntegrationStatus = z.infer<typeof IntegrationStatusSchema>;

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

// --- Auth & User Schemas ---
export const PasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const RegisterSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
  password: PasswordSchema,
  timezone: z.string().max(64).optional(),
});

export const LoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

// --- Workspace Schemas ---
export const CreateWorkspaceSchema = z.object({
  name: z.string().trim().min(2, 'Workspace name must be at least 2 characters').max(80),
});

export const UpdateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  settings: z.record(z.unknown()).optional(),
});

export const AddWorkspaceMemberSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  role: WorkspaceRoleSchema.default('EDITOR'),
});

export const UpdateWorkspaceMemberRoleSchema = z.object({
  role: WorkspaceRoleSchema,
});

// --- Workflow CRUD Schemas ---
export const CreateWorkflowSchema = z.object({
  name: z.string().trim().min(1, 'Workflow name is required').max(160),
  description: z.string().max(1000).optional(),
  privacyMode: z.boolean().optional(),
  graphJson: WorkflowGraphSchema.optional(),
});

export const UpdateWorkflowSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().max(1000).nullable().optional(),
  status: WorkflowStatusSchema.optional(),
  privacyMode: z.boolean().optional(),
});

// --- Credential Schemas ---
export const CreateCredentialSchema = z.object({
  name: z.string().trim().min(1, 'Credential name is required').max(100),
  provider: z.string().trim().min(1).max(60),
  secret: z.string().min(1, 'Secret value is required').max(4096),
});

// --- Integration Catalog ---
export interface IntegrationCatalogItem {
  provider: string;
  name: string;
  description: string;
  category: string;
  authType: 'api_key' | 'oauth2' | 'bot_token' | 'none';
  implementedInPhase: string;
  comingSoon?: boolean;
}

export const INTEGRATION_CATALOG: IntegrationCatalogItem[] = [
  {
    provider: 'http_api',
    name: 'HTTP API',
    description: 'Connect to any REST or GraphQL endpoint with SSRF-guarded requests.',
    category: 'Core',
    authType: 'api_key',
    implementedInPhase: 'Phase 4 / Phase 6',
  },
  {
    provider: 'gemini',
    name: 'Google Gemini',
    description: 'AI text processing, workflow generation, and Workflow Doctor diagnostics.',
    category: 'AI',
    authType: 'api_key',
    implementedInPhase: 'Phase 5',
  },
  {
    provider: 'github',
    name: 'GitHub',
    description: 'Trigger workflows from repository events and manage issues or PRs.',
    category: 'Developer Tools',
    authType: 'oauth2',
    implementedInPhase: 'Phase 6',
  },
  {
    provider: 'gmail',
    name: 'Gmail',
    description: 'Read, classify, and send emails using official Google OAuth scopes.',
    category: 'Communication',
    authType: 'oauth2',
    implementedInPhase: 'Phase 6',
  },
  {
    provider: 'google_sheets',
    name: 'Google Sheets',
    description: 'Append, read, and update spreadsheet rows in real time.',
    category: 'Data',
    authType: 'oauth2',
    implementedInPhase: 'Phase 6',
  },
  {
    provider: 'telegram',
    name: 'Telegram',
    description: 'Send bot notifications and interactive messages to Telegram chats.',
    category: 'Communication',
    authType: 'bot_token',
    implementedInPhase: 'Phase 6',
  },
  {
    provider: 'discord',
    name: 'Discord',
    description: 'Post formatted alerts and embed messages to Discord channels.',
    category: 'Communication',
    authType: 'bot_token',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
  {
    provider: 'notion',
    name: 'Notion',
    description: 'Sync pages, databases, and structured notes with Notion workspaces.',
    category: 'Productivity',
    authType: 'oauth2',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
  {
    provider: 'slack',
    name: 'Slack',
    description: 'Deliver channel notifications and workflow approvals in Slack.',
    category: 'Communication',
    authType: 'oauth2',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
  {
    provider: 'openai',
    name: 'OpenAI',
    description: 'Use GPT models for text transformation and structured extraction.',
    category: 'AI',
    authType: 'api_key',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
  {
    provider: 'google_drive',
    name: 'Google Drive',
    description: 'Watch folders, upload artifacts, and manage Drive files.',
    category: 'Storage',
    authType: 'oauth2',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
  {
    provider: 'google_calendar',
    name: 'Google Calendar',
    description: 'Create and update calendar events from automated schedules.',
    category: 'Productivity',
    authType: 'oauth2',
    implementedInPhase: 'Later',
    comingSoon: true,
  },
];

export const TEMPLATE_CATEGORIES = [
  'Productivity',
  'Developer tools',
  'AI automation',
  'Email',
  'Data processing',
  'Education',
  'Business',
] as const;

export const APP_INFO = {
  name: 'FlowForge AI',
  tagline: 'Automate Anything. Code Nothing.',
  version: '0.2.0',
} as const;

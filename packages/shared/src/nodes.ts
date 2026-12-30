import { z } from 'zod';
import type { NodeCategory } from './schemas.js';
import { normalizeTimezone } from './timezone.js';
import { INTEGRATION_NODE_DEFINITIONS } from './integrations/nodes.js';

export type PortDataType = 'any' | 'json' | 'boolean' | 'text' | 'array';

export interface PortDefinition {
  id: string;
  label: string;
  dataType: PortDataType;
  required?: boolean;
}

export interface NodeFieldSchema {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'boolean' | 'json' | 'credential';
  placeholder?: string;
  helperText?: string;
  required?: boolean;
  min?: number;
  max?: number;
  options?: Array<{ label: string; value: string }>;
  provider?: string;
}

export interface NodeDefinition<TConfig extends z.ZodTypeAny = z.ZodTypeAny> {
  type: string;
  name: string;
  description: string;
  category: NodeCategory;
  icon: string;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  configSchema: TConfig;
  defaultConfig: z.infer<TConfig>;
  fields: NodeFieldSchema[];
  executionAvailable: boolean;
  schemaVersion: number;
  requiresCredential?: boolean;
  credentialProvider?: string;
}

// --- Node Config Schemas ---

export const ManualTriggerConfigSchema = z.object({
  sampleInputJson: z
    .string()
    .max(10000)
    .default('{}')
    .refine(
      (val) => {
        const trimmed = val.trim();
        if (!trimmed) return true;
        try {
          JSON.parse(trimmed);
          return true;
        } catch {
          return false;
        }
      },
      { message: 'Sample Input JSON must be valid JSON (e.g., {"key": "value"} or {})' },
    ),
});

export const ScheduleTriggerConfigSchema = z.object({
  cron: z
    .string()
    .trim()
    .min(5, 'Cron expression is required')
    .max(64)
    .default('0 8 * * *'),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .default('UTC')
    .transform((tz) => normalizeTimezone(tz, 'UTC')),
});

export const WebhookTriggerConfigSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
  path: z
    .string()
    .trim()
    .min(1, 'Webhook path is required')
    .max(120)
    .regex(/^[a-zA-Z0-9/_-]+$/, 'Path may only contain letters, numbers, /, _, and -')
    .default('/hooks/inbound'),
  authType: z.enum(['none', 'bearer_token', 'hmac_signature']).default('bearer_token'),
});

export const HttpRequestConfigSchema = z.object({
  method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  url: z
    .string()
    .trim()
    .default('https://api.example.com/data')
    .refine(
      (val) => {
        if (!val) return true;
        try {
          const parsed = new URL(val);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'A valid http/https URL is required' },
    ),
  authType: z.enum(['none', 'credential', 'api_key', 'bearer_token', 'basic_auth']).default('none'),
  apiKeyHeader: z.string().trim().max(80).default('X-API-Key'),
  queryParamsJson: z.string().max(4000).default('{}'),
  headersJson: z.string().max(4000).default('{}'),
  bodyJson: z.string().max(20000).default(''),
  timeoutMs: z.coerce.number().int().min(500).max(60000).default(10000),
  retries: z.coerce.number().int().min(0).max(5).default(2),
  paginate: z.coerce.boolean().default(false),
  maxPages: z.coerce.number().int().min(1).max(10).default(3),
  nextCursorPath: z.string().trim().max(120).default(''),
});

export const DataTransformConfigSchema = z.object({
  arrayPath: z.string().trim().max(120).default(''),
  mappingsJson: z.string().max(8000).default('{"id": "$.id"}'),
  renameFieldsJson: z.string().max(4000).default('{}'),
  selectFields: z.string().max(1000).default(''),
  defaultsJson: z.string().max(4000).default('{}'),
});

export const JsonParserConfigSchema = z.object({
  inputField: z.string().trim().min(1, 'Input field path is required').default('body'),
  strictMode: z.boolean().default(true),
  onInvalidJson: z.enum(['fail', 'fallback_empty', 'pass_raw']).default('fail'),
});

export const AiTextProcessorConfigSchema = z.object({
  provider: z.enum(['gemini']).default('gemini'),
  model: z.string().trim().min(1, 'Model identifier is required').default('gemini-3.5-flash-lite'),
  prompt: z.string().trim().min(1, 'Prompt is required').max(8000).default('Summarize the input data.'),
  temperature: z.coerce.number().min(0).max(2).default(0.3),
  maxOutputTokens: z.coerce.number().int().min(16).max(8192).default(1024),
});

export const IfElseConfigSchema = z.object({
  leftOperand: z.string().trim().min(1, 'Left operand is required').default('{{input.status}}'),
  operator: z
    .enum(['equals', 'not_equals', 'contains', 'gt', 'lt', 'exists'])
    .default('equals'),
  rightOperand: z.string().max(500).default('200'),
});

export const FilterConfigSchema = z.object({
  field: z.string().trim().min(1, 'Field is required').default('compensation'),
  operator: z
    .enum(['equals', 'not_equals', 'contains', 'gt', 'lt', 'exists'])
    .default('equals'),
  value: z.string().max(500).default('paid'),
  combinator: z.enum(['AND', 'OR']).default('AND'),
  additionalConditionsJson: z.string().max(4000).default('[]'),
});

export const DelayConfigSchema = z.object({
  duration: z.coerce.number().int().min(1).max(86400).default(5),
  unit: z.enum(['seconds', 'minutes', 'hours']).default('seconds'),
});

export const ConsoleOutputConfigSchema = z.object({
  messageTemplate: z.string().trim().min(1, 'Message template is required').max(2000).default('{{input}}'),
  level: z.enum(['info', 'warn', 'debug']).default('info'),
});

export const SaveResultConfigSchema = z.object({
  resultName: z.string().trim().min(1, 'Result name is required').max(120).default('workflow_output'),
  selectedFields: z.string().max(1000).default('*'),
  format: z.enum(['json', 'csv', 'text']).default('json'),
});

export const DataGeneratorFieldSchema = z.object({
  name: z.string().trim().min(1, 'Field name is required').max(80),
  type: z.enum(['sequential_id', 'padded_number', 'name', 'date', 'static', 'rotating']),
  prefix: z.string().max(40).optional(),
  start: z.coerce.number().int().optional(),
  pad: z.coerce.number().int().min(1).max(12).optional(),
  startDate: z.string().max(32).optional(),
  stepDays: z.coerce.number().int().min(0).max(3650).optional(),
  value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  values: z.array(z.union([z.string(), z.number(), z.boolean()])).max(100).optional(),
});

export const DataGeneratorConfigSchema = z.object({
  recordCount: z.coerce.number().int().min(1).max(10000).default(10),
  fieldsJson: z
    .string()
    .min(2, 'Field schema JSON is required')
    .max(16000)
    .default(
      JSON.stringify([
        { name: 'id', type: 'sequential_id', prefix: 'REC-', start: 1 },
        { name: 'name', type: 'name' },
        { name: 'date', type: 'date', startDate: '2025-01-01', stepDays: 1 },
      ]),
    ),
  batchSize: z.coerce.number().int().min(1).max(1000).default(500),
  outputKey: z.string().trim().max(80).default('records'),
});

export const AssertDataConfigSchema = z.object({
  arrayPath: z.string().trim().max(120).default(''),
  expectedCount: z.coerce.number().int().min(-1).max(100000).default(-1),
  minCount: z.coerce.number().int().min(-1).max(100000).default(-1),
  requiredFields: z.string().max(1000).default(''),
  uniqueField: z.string().trim().max(120).default(''),
  failOnViolation: z.coerce.boolean().default(true),
});

// --- Registry ---

export const NODE_DEFINITIONS: NodeDefinition[] = [
  {
    type: 'manual_trigger',
    name: 'Manual Trigger',
    description: 'Start a workflow manually with optional sample JSON input.',
    category: 'trigger',
    icon: 'Play',
    inputs: [],
    outputs: [{ id: 'out', label: 'Output', dataType: 'json' }],
    configSchema: ManualTriggerConfigSchema,
    defaultConfig: { sampleInputJson: '{}' },
    fields: [
      {
        name: 'sampleInputJson',
        label: 'Sample Input JSON',
        type: 'json',
        placeholder: '{"source": "manual"}',
        helperText: 'Optional JSON payload used when testing.',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'schedule_trigger',
    name: 'Schedule Trigger',
    description: 'Run a workflow automatically on a recurring cron schedule.',
    category: 'trigger',
    icon: 'Clock',
    inputs: [],
    outputs: [{ id: 'out', label: 'Tick', dataType: 'json' }],
    configSchema: ScheduleTriggerConfigSchema,
    defaultConfig: { cron: '0 8 * * *', timezone: 'UTC' },
    fields: [
      {
        name: 'cron',
        label: 'Cron Expression',
        type: 'text',
        placeholder: '0 8 * * *',
        required: true,
        helperText: '5-field cron expression (minute hour day month weekday).',
      },
      {
        name: 'timezone',
        label: 'Timezone',
        type: 'text',
        placeholder: 'Asia/Kolkata',
        required: true,
        helperText: 'IANA timezone (e.g. Asia/Kolkata, America/New_York, UTC). Defaults to your local timezone.',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'webhook_trigger',
    name: 'Webhook Trigger',
    description: 'Trigger a workflow when an authenticated HTTP webhook arrives.',
    category: 'trigger',
    icon: 'Webhook',
    inputs: [],
    outputs: [{ id: 'out', label: 'Payload', dataType: 'json' }],
    configSchema: WebhookTriggerConfigSchema,
    defaultConfig: { method: 'POST', path: '/hooks/inbound', authType: 'bearer_token' },
    fields: [
      {
        name: 'method',
        label: 'HTTP Method',
        type: 'select',
        options: [
          { label: 'POST', value: 'POST' },
          { label: 'GET', value: 'GET' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
      {
        name: 'path',
        label: 'Webhook Path',
        type: 'text',
        placeholder: '/hooks/inbound',
        required: true,
      },
      {
        name: 'authType',
        label: 'Authentication',
        type: 'select',
        options: [
          { label: 'Bearer Token', value: 'bearer_token' },
          { label: 'HMAC Signature', value: 'hmac_signature' },
          { label: 'None (Public)', value: 'none' },
        ],
        helperText: 'Webhook endpoint activates automatically when this workflow is activated.',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'http_request',
    name: 'HTTP Request',
    description: 'Call an external REST API with SSRF protection, timeouts, and retries.',
    category: 'action',
    icon: 'Globe',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Response', dataType: 'json' }],
    configSchema: HttpRequestConfigSchema,
    defaultConfig: {
      method: 'GET',
      url: 'https://api.example.com/data',
      authType: 'none',
      apiKeyHeader: 'X-API-Key',
      queryParamsJson: '{}',
      headersJson: '{}',
      bodyJson: '',
      timeoutMs: 10000,
      retries: 2,
      paginate: false,
      maxPages: 3,
      nextCursorPath: '',
    },
    fields: [
      {
        name: 'method',
        label: 'HTTP Method',
        type: 'select',
        options: [
          { label: 'GET', value: 'GET' },
          { label: 'POST', value: 'POST' },
          { label: 'PUT', value: 'PUT' },
          { label: 'PATCH', value: 'PATCH' },
          { label: 'DELETE', value: 'DELETE' },
        ],
      },
      { name: 'url', label: 'Target URL', type: 'text', placeholder: 'https://api.example.com/v1', required: true },
      {
        name: 'authType',
        label: 'Auth Mode',
        type: 'select',
        options: [
          { label: 'None / Use Credential Default', value: 'none' },
          { label: 'Use Selected Credential', value: 'credential' },
          { label: 'Bearer Token (Credential)', value: 'bearer_token' },
          { label: 'API Key Header (Credential)', value: 'api_key' },
          { label: 'Basic Auth (Credential)', value: 'basic_auth' },
        ],
      },
      { name: 'apiKeyHeader', label: 'API Key Header', type: 'text', placeholder: 'X-API-Key' },
      { name: 'queryParamsJson', label: 'Query Params (JSON)', type: 'json' },
      { name: 'headersJson', label: 'Headers (JSON)', type: 'json' },
      { name: 'bodyJson', label: 'Request Body (JSON)', type: 'json' },
      { name: 'timeoutMs', label: 'Timeout (ms)', type: 'number', min: 500, max: 60000 },
      { name: 'retries', label: 'Max Retries', type: 'number', min: 0, max: 5 },
      { name: 'paginate', label: 'Enable Pagination', type: 'boolean' },
      { name: 'maxPages', label: 'Max Pages', type: 'number', min: 1, max: 10 },
      { name: 'nextCursorPath', label: 'Next Cursor / URL Path', type: 'text', placeholder: 'next' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: false,
    credentialProvider: 'http_api',
  },
  {
    type: 'data_transform',
    name: 'Data Transform',
    description: 'Declaratively map, rename, select, and default fields without eval.',
    category: 'action',
    icon: 'Shuffle',
    inputs: [{ id: 'in', label: 'Input', dataType: 'json' }],
    outputs: [{ id: 'out', label: 'Transformed', dataType: 'json' }],
    configSchema: DataTransformConfigSchema,
    defaultConfig: {
      arrayPath: '',
      mappingsJson: '{"id": "$.id"}',
      renameFieldsJson: '{}',
      selectFields: '',
      defaultsJson: '{}',
    },
    fields: [
      {
        name: 'arrayPath',
        label: 'Array Field Path (optional)',
        type: 'text',
        placeholder: 'commits',
        helperText: 'When input is an object containing an array (e.g. commits), map each item.',
      },
      { name: 'mappingsJson', label: 'Field Mapping (JSON)', type: 'json' },
      { name: 'renameFieldsJson', label: 'Rename Fields (JSON)', type: 'json' },
      { name: 'selectFields', label: 'Select Fields (comma-separated)', type: 'text', placeholder: 'id, title, url' },
      { name: 'defaultsJson', label: 'Default Values (JSON)', type: 'json' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'json_parser',
    name: 'JSON Parser',
    description: 'Parse a JSON string field into structured JSON with invalid-JSON handling.',
    category: 'action',
    icon: 'Braces',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Parsed JSON', dataType: 'json' }],
    configSchema: JsonParserConfigSchema,
    defaultConfig: { inputField: 'body', strictMode: true, onInvalidJson: 'fail' },
    fields: [
      { name: 'inputField', label: 'Input Field', type: 'text', required: true },
      { name: 'strictMode', label: 'Strict Mode', type: 'boolean' },
      {
        name: 'onInvalidJson',
        label: 'Invalid JSON Handling',
        type: 'select',
        options: [
          { label: 'Fail execution', value: 'fail' },
          { label: 'Fallback to empty object', value: 'fallback_empty' },
          { label: 'Pass raw string', value: 'pass_raw' },
        ],
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'ai_text_processor',
    name: 'AI Text Processor',
    description: 'Process or summarize text using a configurable Gemini model.',
    category: 'action',
    icon: 'Sparkles',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'AI Output', dataType: 'text' }],
    configSchema: AiTextProcessorConfigSchema,
    defaultConfig: {
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
      prompt: 'Summarize the input data.',
      temperature: 0.3,
      maxOutputTokens: 1024,
    },
    fields: [
      {
        name: 'provider',
        label: 'AI Provider',
        type: 'select',
        options: [{ label: 'Google Gemini', value: 'gemini' }],
      },
      { name: 'model', label: 'Model Identifier', type: 'text', required: true },
      { name: 'prompt', label: 'Prompt Template', type: 'textarea', required: true },
      { name: 'temperature', label: 'Temperature (0–2)', type: 'number', min: 0, max: 2 },
      { name: 'maxOutputTokens', label: 'Max Output Tokens', type: 'number', min: 16, max: 8192 },
    ],
    executionAvailable: true,
    schemaVersion: 1,
    requiresCredential: true,
    credentialProvider: 'gemini',
  },
  {
    type: 'if_else',
    name: 'If / Else',
    description: 'Branch workflow execution along True or False paths based on a condition.',
    category: 'logic',
    icon: 'GitFork',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [
      { id: 'true', label: 'True', dataType: 'any' },
      { id: 'false', label: 'False', dataType: 'any' },
    ],
    configSchema: IfElseConfigSchema,
    defaultConfig: { leftOperand: '{{input.status}}', operator: 'equals', rightOperand: '200' },
    fields: [
      { name: 'leftOperand', label: 'Left Operand', type: 'text', required: true },
      {
        name: 'operator',
        label: 'Operator',
        type: 'select',
        options: [
          { label: 'Equals', value: 'equals' },
          { label: 'Not Equals', value: 'not_equals' },
          { label: 'Contains', value: 'contains' },
          { label: 'Greater Than', value: 'gt' },
          { label: 'Less Than', value: 'lt' },
          { label: 'Exists', value: 'exists' },
        ],
      },
      { name: 'rightOperand', label: 'Right Operand', type: 'text' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'filter',
    name: 'Filter',
    description: 'Filter items using single or combined AND/OR conditions.',
    category: 'logic',
    icon: 'Filter',
    inputs: [{ id: 'in', label: 'Items', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Matched', dataType: 'any' }],
    configSchema: FilterConfigSchema,
    defaultConfig: {
      field: 'compensation',
      operator: 'equals',
      value: 'paid',
      combinator: 'AND',
      additionalConditionsJson: '[]',
    },
    fields: [
      { name: 'field', label: 'Field', type: 'text', required: true },
      {
        name: 'operator',
        label: 'Operator',
        type: 'select',
        options: [
          { label: 'Equals', value: 'equals' },
          { label: 'Not Equals', value: 'not_equals' },
          { label: 'Contains', value: 'contains' },
          { label: 'Greater Than', value: 'gt' },
          { label: 'Less Than', value: 'lt' },
          { label: 'Exists', value: 'exists' },
        ],
      },
      { name: 'value', label: 'Comparison Value', type: 'text' },
      {
        name: 'combinator',
        label: 'Logic Combinator',
        type: 'select',
        options: [
          { label: 'AND', value: 'AND' },
          { label: 'OR', value: 'OR' },
        ],
      },
      { name: 'additionalConditionsJson', label: 'Additional Conditions (JSON)', type: 'json' },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'delay',
    name: 'Delay',
    description: 'Pause workflow execution for a validated duration.',
    category: 'logic',
    icon: 'Hourglass',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Continue', dataType: 'any' }],
    configSchema: DelayConfigSchema,
    defaultConfig: { duration: 5, unit: 'seconds' },
    fields: [
      { name: 'duration', label: 'Duration', type: 'number', min: 1, max: 86400, required: true },
      {
        name: 'unit',
        label: 'Time Unit',
        type: 'select',
        options: [
          { label: 'Seconds', value: 'seconds' },
          { label: 'Minutes', value: 'minutes' },
          { label: 'Hours', value: 'hours' },
        ],
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'console_output',
    name: 'Console Output',
    description: 'Emit a formatted log message to execution logs.',
    category: 'output',
    icon: 'Terminal',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [],
    configSchema: ConsoleOutputConfigSchema,
    defaultConfig: { messageTemplate: '{{input}}', level: 'info' },
    fields: [
      { name: 'messageTemplate', label: 'Message Template', type: 'textarea', required: true },
      {
        name: 'level',
        label: 'Log Level',
        type: 'select',
        options: [
          { label: 'Info', value: 'info' },
          { label: 'Warn', value: 'warn' },
          { label: 'Debug', value: 'debug' },
        ],
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'save_result',
    name: 'Save Result',
    description: 'Persist structured workflow output to execution history.',
    category: 'output',
    icon: 'Database',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [],
    configSchema: SaveResultConfigSchema,
    defaultConfig: { resultName: 'workflow_output', selectedFields: '*', format: 'json' },
    fields: [
      { name: 'resultName', label: 'Result Name', type: 'text', required: true },
      { name: 'selectedFields', label: 'Selected Fields', type: 'text', placeholder: '*' },
      {
        name: 'format',
        label: 'Output Format',
        type: 'select',
        options: [
          { label: 'JSON', value: 'json' },
          { label: 'CSV', value: 'csv' },
          { label: 'Text', value: 'text' },
        ],
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'data_generator',
    name: 'Data Generator',
    description: 'Deterministically generate 1–10,000 structured records in bounded batches without code execution.',
    category: 'action',
    icon: 'Database',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Records', dataType: 'json' }],
    configSchema: DataGeneratorConfigSchema,
    defaultConfig: {
      recordCount: 10,
      fieldsJson: JSON.stringify([
        { name: 'id', type: 'sequential_id', prefix: 'REC-', start: 1 },
        { name: 'name', type: 'name' },
        { name: 'date', type: 'date', startDate: '2025-01-01', stepDays: 1 },
      ]),
      batchSize: 500,
      outputKey: 'records',
    },
    fields: [
      {
        name: 'recordCount',
        label: 'Record Count (1–10,000)',
        type: 'number',
        min: 1,
        max: 10000,
        required: true,
      },
      {
        name: 'fieldsJson',
        label: 'Field Schema (JSON Array)',
        type: 'json',
        required: true,
        helperText:
          'Array of { name, type: "sequential_id"|"padded_number"|"name"|"date"|"static"|"rotating", prefix?, start?, pad?, startDate?, stepDays?, value?, values? }',
      },
      {
        name: 'batchSize',
        label: 'Batch Size (1–1,000)',
        type: 'number',
        min: 1,
        max: 1000,
      },
      {
        name: 'outputKey',
        label: 'Output Key',
        type: 'text',
        placeholder: 'records',
        helperText: 'Wrap generated array under this key (leave empty to output raw array).',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  {
    type: 'assert_data',
    name: 'Assert / Validate Data',
    description: 'Validate record count, required fields, and uniqueness; fail execution on violation.',
    category: 'logic',
    icon: 'ShieldCheck',
    inputs: [{ id: 'in', label: 'Input', dataType: 'any' }],
    outputs: [{ id: 'out', label: 'Validated', dataType: 'any' }],
    configSchema: AssertDataConfigSchema,
    defaultConfig: {
      arrayPath: '',
      expectedCount: -1,
      minCount: -1,
      requiredFields: '',
      uniqueField: '',
      failOnViolation: true,
    },
    fields: [
      {
        name: 'arrayPath',
        label: 'Array Path (Optional)',
        type: 'text',
        placeholder: 'records',
        helperText: 'Dot path to array (auto-detects records/rows/values if blank).',
      },
      {
        name: 'expectedCount',
        label: 'Expected Exact Count (-1 to skip)',
        type: 'number',
        min: -1,
        max: 100000,
      },
      {
        name: 'minCount',
        label: 'Minimum Count (-1 to skip)',
        type: 'number',
        min: -1,
        max: 100000,
      },
      {
        name: 'requiredFields',
        label: 'Required Fields (comma-separated)',
        type: 'text',
        placeholder: 'Name, Project, Start Date',
      },
      {
        name: 'uniqueField',
        label: 'Unique Field',
        type: 'text',
        placeholder: 'id',
      },
      {
        name: 'failOnViolation',
        label: 'Fail Execution on Violation',
        type: 'boolean',
      },
    ],
    executionAvailable: true,
    schemaVersion: 1,
  },
  ...INTEGRATION_NODE_DEFINITIONS,
];

export const NODE_REGISTRY: Record<string, NodeDefinition> = Object.fromEntries(
  NODE_DEFINITIONS.map((def) => [def.type, def]),
);

export function getNodeDefinition(type: string): NodeDefinition | undefined {
  return NODE_REGISTRY[type];
}

export function listNodeDefinitions(): NodeDefinition[] {
  return NODE_DEFINITIONS;
}

export function validateNodeConfig(
  type: string,
  config: Record<string, unknown>,
): { success: true; data: Record<string, unknown> } | { success: false; errors: string[] } {
  const def = getNodeDefinition(type);
  if (!def) {
    return { success: false, errors: [`Unknown node type "${type}"`] };
  }
  const parsed = def.configSchema.safeParse(config);
  if (!parsed.success) {
    return {
      success: false,
      errors: parsed.error.errors.map((e) => `${e.path.join('.') || 'config'}: ${e.message}`),
    };
  }
  return { success: true, data: parsed.data as Record<string, unknown> };
}

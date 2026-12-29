import { z } from 'zod';

export interface MappableField {
  path: string;
  expression: string;
  jsonPath: string;
  type: 'string' | 'number' | 'boolean' | 'array' | 'object' | 'null';
  samplePreview: string;
}

export function extractMappableFields(
  sample: unknown,
  prefix = '',
  maxDepth = 4,
): MappableField[] {
  const fields: MappableField[] = [];
  if (sample === null || sample === undefined || maxDepth < 0) return fields;

  if (Array.isArray(sample)) {
    const first = sample[0];
    if (prefix) {
      fields.push({
        path: prefix,
        expression: `{{input.${prefix}}}`,
        jsonPath: `$.${prefix}`,
        type: 'array',
        samplePreview: `Array(${sample.length})`,
      });
    } else {
      fields.push({
        path: '',
        expression: '{{input}}',
        jsonPath: '$',
        type: 'array',
        samplePreview: `Array(${sample.length})`,
      });
    }
    if (first !== undefined && typeof first === 'object' && first !== null && maxDepth > 0) {
      const itemPrefix = prefix ? `${prefix}[0]` : '[0]';
      fields.push(...extractMappableFields(first, itemPrefix, maxDepth - 1));
    }
    return fields;
  }

  if (typeof sample === 'object') {
    for (const [key, val] of Object.entries(sample as Record<string, unknown>)) {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      if (val === null) {
        fields.push({
          path: nextPath,
          expression: `{{input.${nextPath}}}`,
          jsonPath: `$.${nextPath}`,
          type: 'null',
          samplePreview: 'null',
        });
      } else if (Array.isArray(val)) {
        fields.push({
          path: nextPath,
          expression: `{{input.${nextPath}}}`,
          jsonPath: `$.${nextPath}`,
          type: 'array',
          samplePreview: `Array(${val.length})`,
        });
        if (val.length > 0 && typeof val[0] === 'object' && val[0] !== null && maxDepth > 0) {
          fields.push(...extractMappableFields(val[0], `${nextPath}[0]`, maxDepth - 1));
        }
      } else if (typeof val === 'object') {
        fields.push({
          path: nextPath,
          expression: `{{input.${nextPath}}}`,
          jsonPath: `$.${nextPath}`,
          type: 'object',
          samplePreview: `{${Object.keys(val as object).slice(0, 3).join(', ')}}`,
        });
        if (maxDepth > 0) {
          fields.push(...extractMappableFields(val, nextPath, maxDepth - 1));
        }
      } else {
        const preview = String(val);
        fields.push({
          path: nextPath,
          expression: `{{input.${nextPath}}}`,
          jsonPath: `$.${nextPath}`,
          type: typeof val as 'string' | 'number' | 'boolean',
          samplePreview: preview.length > 40 ? `${preview.slice(0, 37)}...` : preview,
        });
      }
    }
  }

  return fields;
}

export function getKnownUpstreamSample(nodeType: string): unknown {
  switch (nodeType) {
    case 'github_list_commits':
      return {
        commits: [
          {
            sha: 'abc1234',
            message: 'feat: initial commit',
            author: 'octocat',
            date: '2025-01-01T00:00:00Z',
          },
        ],
        count: 1,
      };
    case 'github_list_issues':
      return {
        issues: [
          {
            id: 1,
            number: 1,
            title: 'Sample issue',
            state: 'open',
            author: 'octocat',
            created_at: '2025-01-01T00:00:00Z',
            html_url: 'https://github.com/owner/repo/issues/1',
            labels: ['bug'],
          },
        ],
        count: 1,
      };
    case 'github_get_repository':
      return {
        id: 1,
        name: 'flowforge-ai',
        fullName: 'owner/flowforge-ai',
        description: 'Repository description',
        private: false,
        htmlUrl: 'https://github.com/owner/flowforge-ai',
        defaultBranch: 'main',
        stargazersCount: 10,
        openIssuesCount: 1,
      };
    case 'github_create_issue':
      return {
        id: 1,
        number: 1,
        title: 'Created issue',
        state: 'open',
        htmlUrl: 'https://github.com/owner/repo/issues/1',
      };
    case 'github_list_repositories':
      return {
        repositories: [
          {
            id: 1,
            name: 'flowforge-ai',
            fullName: 'owner/flowforge-ai',
            private: false,
            htmlUrl: 'https://github.com/owner/flowforge-ai',
            defaultBranch: 'main',
            openIssuesCount: 1,
          },
        ],
        count: 1,
      };
    case 'github_list_pull_requests':
      return { pullRequests: [{ number: 1, title: 'Sample PR', state: 'open' }], count: 1 };
    case 'gmail_search_messages':
      return {
        messages: [
          {
            id: 'msg-1',
            threadId: 'thr-1',
            subject: 'Sample subject',
            from: 'sender@domain.com',
            date: '2025-01-01T00:00:00Z',
            snippet: 'Preview',
          },
        ],
        count: 1,
      };
    case 'gmail_get_message':
      return {
        id: 'msg-1',
        threadId: 'thr-1',
        subject: 'Sample subject',
        from: 'sender@domain.com',
        to: 'recipient@domain.com',
        date: '2025-01-01T00:00:00Z',
        snippet: 'Preview',
        body: 'Message body',
      };
    case 'gmail_create_draft':
      return {
        draftId: 'draft-1',
        messageId: 'msg-1',
        to: 'recipient@domain.com',
        subject: 'Sample subject',
      };
    case 'gmail_send_message':
      return {
        messageId: 'msg-1',
        threadId: 'thr-1',
        to: 'recipient@domain.com',
        subject: 'Sample subject',
        status: 'sent',
      };
    case 'google_sheets_create_spreadsheet':
      return {
        spreadsheetId: '1abcXYZ',
        spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/1abcXYZ',
        title: 'FlowForge Export',
      };
    case 'google_sheets_find_rows':
      return { matches: [{ __rowNumber: 2, Name: 'Sample' }], count: 1 };
    case 'google_sheets_update_rows':
      return { updatedRange: 'Sheet1!A2:C2', updatedRows: 1, updatedCells: 3 };
    case 'data_generator':
      return { records: [{ id: 'REC-1', name: 'Developer 001', date: '2025-01-01' }], count: 1 };
    case 'ai_text_processor':
      return { text: '{"records":[]}', model: 'gemini-2.5-flash', finishReason: 'STOP' };
    case 'http_request':
      return { status: 200, body: { id: 1, status: 'ok' }, headers: {} };
    case 'google_sheets_get_rows':
      return { rows: [{ Name: 'Developer 001', Project: 'FlowForge' }], headers: ['Name', 'Project'], count: 1 };
    case 'google_sheets_append_rows':
      return { updatedRows: 1, metrics: { fetched: 1, processed: 1, inserted: 1, skipped: 0, failed: 0 } };
    default:
      return {};
  }
}

export type FieldMappingMode = 'path' | 'template' | 'json_path' | 'none';

export interface FieldMappingRule {
  mode: FieldMappingMode;
  expectArray?: boolean;
  itemFieldOnly?: boolean;
  reason?: string;
}

const PLAIN_PATH_FIELDS = new Set([
  'arrayPath',
  'inputField',
  'uniqueField',
  'dedupeKeyField',
  'field',
  'nextCursorPath',
]);

const ITEM_FIELD_ONLY_PATHS = new Set(['uniqueField', 'dedupeKeyField']);

const RESTRICTED_FIELD_TYPES = new Set(['number', 'boolean', 'select', 'credential']);

const FORBIDDEN_PATH_SEGMENTS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'process',
  'env',
  'global',
  'globalThis',
  'require',
  'module',
  'eval',
  'Function',
]);

export function getFieldMappingRule(fieldName: string, fieldType?: string): FieldMappingRule {
  if (fieldType && RESTRICTED_FIELD_TYPES.has(fieldType)) {
    return {
      mode: 'none',
      reason: `Field "${fieldName}" (${fieldType}) does not accept mapped expressions.`,
    };
  }
  if (fieldName === 'arrayPath') {
    return { mode: 'path', expectArray: true };
  }
  if (PLAIN_PATH_FIELDS.has(fieldName)) {
    return {
      mode: 'path',
      itemFieldOnly: ITEM_FIELD_ONLY_PATHS.has(fieldName),
    };
  }
  if (fieldName === 'mappingsJson') {
    return { mode: 'json_path' };
  }
  return { mode: 'template' };
}

export function resolveMappedValueForField(
  field: MappableField,
  targetFieldName: string,
  targetFieldType?: string,
): { ok: true; value: string; mode: FieldMappingMode } | { ok: false; reason: string } {
  const rule = getFieldMappingRule(targetFieldName, targetFieldType);
  if (rule.mode === 'none') {
    return { ok: false, reason: rule.reason ?? 'Target field is incompatible with mapping.' };
  }
  if (rule.expectArray && field.type !== 'array') {
    return {
      ok: false,
      reason: `"${targetFieldName}" requires an array field, but "${field.path || 'input'}" is ${field.type}.`,
    };
  }
  if (rule.mode === 'path') {
    let clean = field.path.trim();
    if (!clean) {
      return {
        ok: false,
        reason: `"${targetFieldName}" requires a named field path (cannot be root input).`,
      };
    }
    if (rule.itemFieldOnly) {
      clean = clean.replace(/^[^.]*\[\d+\]\./, '').replace(/^\[\d+\]\./, '');
    }
    return { ok: true, value: clean, mode: 'path' };
  }
  if (rule.mode === 'json_path') {
    return { ok: true, value: field.jsonPath, mode: 'json_path' };
  }
  return { ok: true, value: field.expression, mode: 'template' };
}

export function isUnsafePathSyntax(rawPath: string): string | null {
  const path = rawPath.trim();
  if (!path) return null;
  if (/[();=`${}]/.test(path)) {
    return `Unsafe or invalid path syntax "${path}". Plain path fields must not contain {{...}}, $, or operators.`;
  }
  const segments = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      return `Access to "${seg}" is forbidden in path expressions.`;
    }
  }
  return null;
}

export function previewSafeExpression(
  template: string,
  sampleInput: unknown,
  mode: 'template' | 'path' = 'template',
): {
  resolved: unknown;
  type: string;
  missingPaths: string[];
  error?: string;
} {
  const trimmed = template.trim();
  const missingPaths: string[] = [];

  const getPath = (obj: unknown, path: string): { value: unknown; error?: string } => {
    if (!path || path === 'input') return { value: obj };
    const clean = path.startsWith('input.') ? path.slice(6) : path;
    const unsafe = isUnsafePathSyntax(clean);
    if (unsafe) return { value: undefined, error: unsafe };

    const parts = clean.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let curr: unknown = obj;
    for (const part of parts) {
      if (curr === null || curr === undefined || typeof curr !== 'object') {
        missingPaths.push(path);
        return { value: undefined };
      }
      curr = (curr as Record<string, unknown>)[part];
    }
    if (curr === undefined) missingPaths.push(path);
    return { value: curr };
  };

  if (mode === 'path') {
    const unsafe = isUnsafePathSyntax(trimmed);
    if (unsafe) {
      return { resolved: undefined, type: 'error', missingPaths, error: unsafe };
    }
    const res = getPath(sampleInput, trimmed);
    return {
      resolved: res.value,
      type: Array.isArray(res.value) ? 'array' : res.value === null ? 'null' : typeof res.value,
      missingPaths,
      error: res.error,
    };
  }

  const singleMatch = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(trimmed);
  if (singleMatch) {
    const res = getPath(sampleInput, singleMatch[1]!);
    return {
      resolved: res.value,
      type: res.error
        ? 'error'
        : Array.isArray(res.value)
          ? 'array'
          : res.value === null
            ? 'null'
            : typeof res.value,
      missingPaths,
      error: res.error,
    };
  }

  let firstError: string | undefined;
  const resolvedStr = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr: string) => {
    const res = getPath(sampleInput, expr.trim());
    if (res.error && !firstError) firstError = res.error;
    if (res.value === undefined || res.value === null) return '';
    return typeof res.value === 'object' ? JSON.stringify(res.value) : String(res.value);
  });

  return { resolved: resolvedStr, type: firstError ? 'error' : 'string', missingPaths, error: firstError };
}

export const SimulateWorkflowRequestSchema = z.object({
  graph: z.unknown().optional(),
  sampleInput: z.unknown().optional(),
  mockOverrides: z.record(z.unknown()).optional(),
  persistSimulation: z.boolean().default(false),
});

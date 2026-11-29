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
      return { issues: [{ number: 1, title: 'Sample issue', state: 'open', author: 'octocat' }], count: 1 };
    case 'github_list_pull_requests':
      return { pullRequests: [{ number: 1, title: 'Sample PR', state: 'open' }], count: 1 };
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

export function previewSafeExpression(template: string, sampleInput: unknown): {
  resolved: unknown;
  type: string;
  missingPaths: string[];
} {
  const trimmed = template.trim();
  const missingPaths: string[] = [];

  const getPath = (obj: unknown, path: string): unknown => {
    if (!path || path === 'input') return obj;
    const clean = path.startsWith('input.') ? path.slice(6) : path;
    const parts = clean.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
    let curr: unknown = obj;
    for (const part of parts) {
      if (curr === null || curr === undefined || typeof curr !== 'object') {
        missingPaths.push(path);
        return undefined;
      }
      curr = (curr as Record<string, unknown>)[part];
    }
    if (curr === undefined) missingPaths.push(path);
    return curr;
  };

  const singleMatch = /^\{\{\s*([^}]+?)\s*\}\}$/.exec(trimmed);
  if (singleMatch) {
    const val = getPath(sampleInput, singleMatch[1]!);
    return {
      resolved: val,
      type: Array.isArray(val) ? 'array' : val === null ? 'null' : typeof val,
      missingPaths,
    };
  }

  const resolvedStr = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_m, expr: string) => {
    const val = getPath(sampleInput, expr.trim());
    if (val === undefined || val === null) return '';
    return typeof val === 'object' ? JSON.stringify(val) : String(val);
  });

  return { resolved: resolvedStr, type: 'string', missingPaths };
}

export const SimulateWorkflowRequestSchema = z.object({
  graph: z.unknown().optional(),
  sampleInput: z.unknown().optional(),
  mockOverrides: z.record(z.unknown()).optional(),
  persistSimulation: z.boolean().default(false),
});

const FORBIDDEN_SEGMENTS = new Set([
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

const MAX_EXPR_LENGTH = 400;
const MAX_PATH_DEPTH = 10;

export interface ExpressionScope {
  input: unknown;
  nodes: Record<string, { output: unknown }>;
  execution: {
    id: string;
    startedAt: string;
    workflowId: string;
    triggerType: string;
  };
}

export class ExpressionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExpressionError';
  }
}

export function getBySafePath(root: unknown, rawPath: string): unknown {
  const path = rawPath.trim();
  if (!path || path.length > MAX_EXPR_LENGTH) {
    throw new ExpressionError('Expression path is empty or exceeds maximum length.');
  }

  // Reject function calls, operators, or assignments
  if (/[();=`${}]/.test(path)) {
    throw new ExpressionError(`Unsafe syntax in expression: "${path}"`);
  }

  // Convert bracket notation items[0].title -> items.0.title
  const normalized = path.replace(/\[(\d+)\]/g, '.$1');
  const segments = normalized.split('.').filter(Boolean);

  if (segments.length > MAX_PATH_DEPTH) {
    throw new ExpressionError('Expression nesting depth exceeds limit.');
  }

  let current: unknown = root;
  for (const seg of segments) {
    if (FORBIDDEN_SEGMENTS.has(seg)) {
      throw new ExpressionError(`Access to "${seg}" is forbidden in expressions.`);
    }
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else if (typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, seg)) {
        return undefined;
      }
      current = (current as Record<string, unknown>)[seg];
    } else {
      return undefined;
    }
  }
  return current;
}

export function resolveExpressionValue(
  raw: string,
  scope: ExpressionScope,
  options: { throwOnMissing?: boolean } = {},
): unknown {
  const trimmed = raw.trim();
  const singleMatch = trimmed.match(/^\{\{\s*([^{}]+?)\s*\}\}$/);
  if (singleMatch) {
    const expr = singleMatch[1]!;
    const val = getBySafePath(scope, expr);
    if (val === undefined && options.throwOnMissing) {
      throw new ExpressionError(`Variable "{{${expr}}}" is undefined.`);
    }
    return val;
  }

  return resolveTemplateString(raw, scope, options);
}

export function resolveTemplateString(
  template: string,
  scope: ExpressionScope,
  options: { throwOnMissing?: boolean } = {},
): string {
  return template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_match, expr: string) => {
    const val = getBySafePath(scope, expr);
    if (val === undefined) {
      if (options.throwOnMissing) {
        throw new ExpressionError(`Variable "{{${expr}}}" is undefined.`);
      }
      return '';
    }
    if (typeof val === 'object') {
      return JSON.stringify(val);
    }
    return String(val);
  });
}

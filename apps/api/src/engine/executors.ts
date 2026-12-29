import { callGeminiWithRetryAndFallback } from '../ai/gemini-client.js';
import {
  AiTextProcessorConfigSchema,
  AssertDataConfigSchema,
  ConsoleOutputConfigSchema,
  DataGeneratorConfigSchema,
  DataGeneratorFieldSchema,
  DataTransformConfigSchema,
  DelayConfigSchema,
  FilterConfigSchema,
  HttpRequestConfigSchema,
  IfElseConfigSchema,
  JsonParserConfigSchema,
  ManualTriggerConfigSchema,
  SaveResultConfigSchema,
  ScheduleTriggerConfigSchema,
  WebhookTriggerConfigSchema,
} from '@flowforge/shared';
import {
  getBySafePath,
  resolveExpressionValue,
  resolveTemplateString,
  type ExpressionScope,
} from './expressions.js';
import { redactSecrets, truncatePayload } from './redact.js';
import { assertSafeOutboundUrl } from './ssrf.js';
import type { NodeExecutionContext, NodeExecutor, NodeExecutorResult } from './types.js';
import {
  buildHttpAuthHeaders,
  parseHttpApiCredential,
} from '../integrations/providers/http-api.js';
import {
  executeIntegrationNode,
  isIntegrationNodeType,
} from '../integrations/registry.js';

export class PermanentNodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentNodeError';
  }
}

export class RetryableNodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableNodeError';
  }
}

function buildScope(input: unknown, context: NodeExecutionContext): ExpressionScope {
  const nodes: Record<string, { output: unknown }> = {};
  for (const [k, v] of Object.entries(context.nodeOutputs)) {
    nodes[k] = { output: v };
  }
  return {
    input,
    nodes,
    execution: {
      id: context.executionId,
      startedAt: context.workflowStartedAt,
      workflowId: context.workflowId,
      triggerType: context.triggerType,
    },
  };
}

function safeJsonParse(raw: string, label: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new PermanentNodeError(`${label} must be a JSON object.`);
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    if (err instanceof PermanentNodeError) throw err;
    throw new PermanentNodeError(`Invalid JSON in ${label}.`);
  }
}

function evaluateCondition(left: unknown, operator: string, right: unknown): boolean {
  const leftStr = left === undefined || left === null ? '' : String(left);
  const rightStr = right === undefined || right === null ? '' : String(right);

  switch (operator) {
    case 'equals':
      return leftStr === rightStr;
    case 'not_equals':
      return leftStr !== rightStr;
    case 'contains':
      return leftStr.toLowerCase().includes(rightStr.toLowerCase());
    case 'starts_with':
      return leftStr.toLowerCase().startsWith(rightStr.toLowerCase());
    case 'ends_with':
      return leftStr.toLowerCase().endsWith(rightStr.toLowerCase());
    case 'gt':
      return Number(left) > Number(right);
    case 'lt':
      return Number(left) < Number(right);
    case 'exists':
      return left !== undefined && left !== null && leftStr !== '';
    case 'empty':
      return (
        left === undefined ||
        left === null ||
        leftStr === '' ||
        (Array.isArray(left) && left.length === 0)
      );
    default:
      return false;
  }
}

const manualTriggerExecutor: NodeExecutor = async ({ node, input }) => {
  const cfg = ManualTriggerConfigSchema.parse(node.config ?? {});
  if (input !== undefined && input !== null && Object.keys(input as object).length > 0) {
    return { output: input, activeOutputPorts: ['out'] };
  }
  const sample = cfg.sampleInputJson.trim() ? JSON.parse(cfg.sampleInputJson) : {};
  return { output: sample, activeOutputPorts: ['out'] };
};

const scheduleTriggerExecutor: NodeExecutor = async ({ node, input }) => {
  const cfg = ScheduleTriggerConfigSchema.parse(node.config ?? {});
  return {
    output: {
      ...(typeof input === 'object' && input !== null ? input : {}),
      scheduledAt: new Date().toISOString(),
      cron: cfg.cron,
      timezone: cfg.timezone,
    },
    activeOutputPorts: ['out'],
  };
};

const webhookTriggerExecutor: NodeExecutor = async ({ node, input }) => {
  const cfg = WebhookTriggerConfigSchema.parse(node.config ?? {});
  return {
    output: input ?? { method: cfg.method, path: cfg.path, receivedAt: new Date().toISOString() },
    activeOutputPorts: ['out'],
  };
};

const httpRequestExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = HttpRequestConfigSchema.parse(node.config ?? {});
  const scope = buildScope(input, context);

  const resolvedUrl = resolveTemplateString(cfg.url, scope);
  const targetUrl = await assertSafeOutboundUrl(resolvedUrl);

  const queryParams = safeJsonParse(cfg.queryParamsJson, 'queryParamsJson');
  for (const [k, v] of Object.entries(queryParams)) {
    if (v !== undefined && v !== null) {
      targetUrl.searchParams.set(k, String(v));
    }
  }

  const headersObj = safeJsonParse(cfg.headersJson, 'headersJson');
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(headersObj)) {
    headers[k] = resolveTemplateString(String(v), scope);
  }

  const secretsToRedact: string[] = [];
  if (node.credentialId) {
    const secret = await context.getCredential(node.credentialId);
    const parsedCred = parseHttpApiCredential(secret);
    const authResult = buildHttpAuthHeaders(parsedCred, cfg.authType, cfg.apiKeyHeader);
    secretsToRedact.push(...authResult.secrets);
    for (const [hk, hv] of Object.entries(authResult.headers)) {
      if (!headers[hk] && !headers[hk.toLowerCase()]) {
        headers[hk] = hv;
      }
    }
  }

  let body: string | undefined;
  if (cfg.method !== 'GET' && cfg.bodyJson.trim()) {
    body = resolveTemplateString(cfg.bodyJson, scope);
    if (!headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.min(cfg.timeoutMs, context.limits.maxNodeDurationMs));
  const onParentAbort = () => controller.abort();
  context.signal.addEventListener('abort', onParentAbort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(targetUrl.toString(), {
        method: cfg.method,
        headers,
        body,
        redirect: 'manual', // SSRF protection: do not auto-follow redirects
        signal: controller.signal,
      });
    } catch (err) {
      if (context.signal.aborted) throw err;
      throw new RetryableNodeError(`HTTP request failed: ${(err as Error).message}`);
    }

    if (response.status >= 300 && response.status < 400) {
      throw new PermanentNodeError(
        `HTTP redirect (${response.status}) blocked by SSRF policy.`,
      );
    }

    const buf = await response.arrayBuffer();
    if (buf.byteLength > context.limits.maxHttpResponseBytes) {
      throw new PermanentNodeError(
        `HTTP response exceeded maximum size limit (${context.limits.maxHttpResponseBytes} bytes).`,
      );
    }

    const text = new TextDecoder().decode(buf);
    let parsedBody: unknown = text;
    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('application/json') || text.trim().startsWith('{') || text.trim().startsWith('[')) {
      try {
        parsedBody = JSON.parse(text);
      } catch {
        parsedBody = text;
      }
    }

    if (response.status === 429 || response.status >= 500) {
      throw new RetryableNodeError(`Upstream returned HTTP ${response.status}`);
    }

    if (response.status >= 400) {
      throw new PermanentNodeError(
        String(redactSecrets(`HTTP ${response.status}: ${text.slice(0, 300)}`, secretsToRedact)),
      );
    }

    const safeHeaders: Record<string, string> = {};
    response.headers.forEach((v, k) => {
      safeHeaders[k] = v;
    });

    // Optional bounded pagination when enabled for GET requests
    if (cfg.paginate && cfg.method === 'GET' && cfg.nextCursorPath.trim() && cfg.maxPages > 1) {
      const pages: unknown[] = [parsedBody];
      let nextVal = getBySafePath(parsedBody, cfg.nextCursorPath.trim());
      for (let pageIdx = 1; pageIdx < cfg.maxPages && nextVal; pageIdx++) {
        const nextStr = String(nextVal);
        const pageUrl = nextStr.startsWith('http://') || nextStr.startsWith('https://')
          ? await assertSafeOutboundUrl(nextStr)
          : new URL(targetUrl.toString());
        if (!nextStr.startsWith('http://') && !nextStr.startsWith('https://')) {
          pageUrl.searchParams.set('cursor', nextStr);
        }
        const pageRes = await fetch(pageUrl.toString(), {
          method: 'GET',
          headers,
          redirect: 'manual',
          signal: controller.signal,
        });
        if (!pageRes.ok) break;
        const pageText = await pageRes.text();
        let pageJson: unknown = pageText;
        try {
          pageJson = JSON.parse(pageText);
        } catch {
          // keep text
        }
        pages.push(pageJson);
        nextVal = getBySafePath(pageJson, cfg.nextCursorPath.trim());
      }
      return {
        output: {
          statusCode: response.status,
          headers: redactSecrets(safeHeaders, secretsToRedact),
          body: parsedBody,
          pages,
          pagesFetched: pages.length,
        },
        activeOutputPorts: ['out'],
      };
    }

    return {
      output: {
        statusCode: response.status,
        headers: redactSecrets(safeHeaders, secretsToRedact),
        body: parsedBody,
      },
      activeOutputPorts: ['out'],
    };
  } finally {
    clearTimeout(timeout);
    context.signal.removeEventListener('abort', onParentAbort);
  }
};

const dataTransformExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = DataTransformConfigSchema.parse(node.config ?? {});
  const scope = buildScope(input, context);

  const mappings = safeJsonParse(cfg.mappingsJson, 'mappingsJson');
  const renames = safeJsonParse(cfg.renameFieldsJson, 'renameFieldsJson');
  const defaults = safeJsonParse(cfg.defaultsJson, 'defaultsJson');
  const selected = cfg.selectFields
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const transformRecord = (record: unknown): Record<string, unknown> => {
    const base: Record<string, unknown> =
      record !== null && typeof record === 'object' && !Array.isArray(record)
        ? { ...(record as Record<string, unknown>) }
        : { value: record };

    const out: Record<string, unknown> = {};

    // Apply mappings
    if (Object.keys(mappings).length > 0) {
      for (const [targetKey, pathExpr] of Object.entries(mappings)) {
        if (targetKey === '__proto__' || targetKey === 'constructor' || targetKey === 'prototype') {
          throw new PermanentNodeError(`Forbidden target key "${targetKey}"`);
        }
        if (typeof pathExpr === 'string' && pathExpr.startsWith('$.')) {
          out[targetKey] = getBySafePath(base, pathExpr.slice(2));
        } else if (typeof pathExpr === 'string' && pathExpr.includes('{{')) {
          out[targetKey] = resolveExpressionValue(pathExpr, { ...scope, input: base });
        } else {
          out[targetKey] = pathExpr;
        }
      }
    } else {
      Object.assign(out, base);
    }

    // Apply renames
    for (const [oldKey, newKey] of Object.entries(renames)) {
      if (typeof newKey === 'string' && Object.prototype.hasOwnProperty.call(out, oldKey)) {
        out[newKey] = out[oldKey];
        delete out[oldKey];
      }
    }

    // Apply defaults
    for (const [k, defVal] of Object.entries(defaults)) {
      if (out[k] === undefined || out[k] === null || out[k] === '') {
        out[k] = defVal;
      }
    }

    // Select fields
    if (selected.length > 0) {
      const filtered: Record<string, unknown> = {};
      for (const key of selected) {
        if (Object.prototype.hasOwnProperty.call(out, key)) {
          filtered[key] = out[key];
        }
      }
      return filtered;
    }

    return out;
  };

  const sourceInput =
    cfg.arrayPath.trim().length > 0 && !Array.isArray(input)
      ? getBySafePath(input, cfg.arrayPath.trim())
      : input;

  const output = Array.isArray(sourceInput)
    ? sourceInput.map(transformRecord)
    : transformRecord(sourceInput);
  return { output, activeOutputPorts: ['out'] };
};

const jsonParserExecutor: NodeExecutor = async ({ node, input }) => {
  const cfg = JsonParserConfigSchema.parse(node.config ?? {});
  const raw =
    typeof input === 'string' ? input : getBySafePath(input, cfg.inputField);

  if (typeof raw !== 'string') {
    if (raw !== undefined && typeof raw === 'object') {
      return { output: raw, activeOutputPorts: ['out'] };
    }
    if (cfg.onInvalidJson === 'fallback_empty') {
      return { output: {}, activeOutputPorts: ['out'] };
    }
    if (cfg.onInvalidJson === 'pass_raw') {
      return { output: { raw }, activeOutputPorts: ['out'] };
    }
    throw new PermanentNodeError(`Field "${cfg.inputField}" is not a JSON string.`);
  }

  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned) as unknown;
    return { output: parsed, activeOutputPorts: ['out'] };
  } catch {
    if (cfg.onInvalidJson === 'fallback_empty') {
      return { output: {}, activeOutputPorts: ['out'] };
    }
    if (cfg.onInvalidJson === 'pass_raw') {
      return { output: { raw }, activeOutputPorts: ['out'] };
    }
    throw new PermanentNodeError('Failed to parse JSON string.');
  }
};

const aiTextProcessorExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = AiTextProcessorConfigSchema.parse(node.config ?? {});
  let apiKey = '';

  if (context.resolveGeminiKey) {
    const resolved = await context.resolveGeminiKey(node.credentialId);
    apiKey = resolved.apiKey;
  } else if (node.credentialId) {
    apiKey = await context.getCredential(node.credentialId);
  } else {
    throw new PermanentNodeError(
      'AI Text Processor requires a configured Gemini credential.',
    );
  }

  if (!apiKey) {
    throw new PermanentNodeError('Configured Gemini credential could not be resolved.');
  }

  const scope = buildScope(input, context);
  const renderedPrompt = resolveTemplateString(cfg.prompt, scope);
  const inputContext =
    typeof input === 'string' ? input : JSON.stringify(truncatePayload(input, 16000));

  let aiResult;
  try {
    aiResult = await callGeminiWithRetryAndFallback({
      apiKey,
      model: cfg.model,
      contents: `${renderedPrompt}\n\nInput Data:\n${inputContext}`,
      temperature: cfg.temperature,
      maxOutputTokens: cfg.maxOutputTokens,
      verifyModel: false,
      throwOnMaxTokens: false,
    });
  } catch (err) {
    const msg = String(redactSecrets((err as Error)?.message ?? 'Gemini request failed.', [apiKey]));
    throw new PermanentNodeError(msg);
  }

  if (aiResult.finishReason === 'MAX_TOKENS') {
    context.log('warn', 'AI Text Processor output was truncated (finishReason: MAX_TOKENS).');
  }

  return {
    output: {
      text: aiResult.text,
      model: aiResult.model,
      finishReason: aiResult.finishReason ?? null,
      usageMetadata: aiResult.usage ?? null,
    },
    activeOutputPorts: ['out'],
  };
};

const ifElseExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = IfElseConfigSchema.parse(node.config ?? {});
  const scope = buildScope(input, context);
  const leftVal = resolveExpressionValue(cfg.leftOperand, scope);
  const rightVal = resolveExpressionValue(cfg.rightOperand, scope);
  const matched = evaluateCondition(leftVal, cfg.operator, rightVal);

  return {
    output: {
      conditionMatched: matched,
      branch: matched ? 'true' : 'false',
      input,
    },
    activeOutputPorts: [matched ? 'true' : 'false'],
  };
};

const filterExecutor: NodeExecutor = async ({ node, input }) => {
  const cfg = FilterConfigSchema.parse(node.config ?? {});
  const extraConditions = cfg.additionalConditionsJson.trim()
    ? (JSON.parse(cfg.additionalConditionsJson) as Array<{
        field: string;
        operator: string;
        value: string;
      }>)
    : [];

  const allConditions = [
    { field: cfg.field, operator: cfg.operator, value: cfg.value },
    ...extraConditions,
  ];

  const matchesItem = (item: unknown): boolean => {
    const results = allConditions.map((c) =>
      evaluateCondition(getBySafePath(item, c.field), c.operator, c.value),
    );
    return cfg.combinator === 'OR' ? results.some(Boolean) : results.every(Boolean);
  };

  if (Array.isArray(input)) {
    const filtered = input.filter(matchesItem);
    return { output: filtered, activeOutputPorts: ['out'] };
  }

  // Also support { body: [...] } from HTTP Request seamlessly
  if (
    input !== null &&
    typeof input === 'object' &&
    Array.isArray((input as Record<string, unknown>).body)
  ) {
    const filtered = ((input as Record<string, unknown>).body as unknown[]).filter(matchesItem);
    return { output: filtered, activeOutputPorts: ['out'] };
  }

  return {
    output: matchesItem(input) ? [input] : [],
    activeOutputPorts: ['out'],
  };
};

const delayExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = DelayConfigSchema.parse(node.config ?? {});
  const multiplier = cfg.unit === 'hours' ? 3600 : cfg.unit === 'minutes' ? 60 : 1;
  const delayMs = Math.min(cfg.duration * multiplier, context.limits.maxDelaySeconds) * 1000;

  await new Promise<void>((resolve, reject) => {
    if (context.signal.aborted) {
      reject(new Error('Execution cancelled during delay'));
      return;
    }
    const timer = setTimeout(() => {
      context.signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);

    function onAbort() {
      clearTimeout(timer);
      reject(new Error('Execution cancelled during delay'));
    }

    context.signal.addEventListener('abort', onAbort, { once: true });
  });

  return { output: input, activeOutputPorts: ['out'] };
};

const consoleOutputExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = ConsoleOutputConfigSchema.parse(node.config ?? {});
  const scope = buildScope(input, context);
  const rendered = resolveTemplateString(cfg.messageTemplate, scope);
  const safeMessage = String(redactSecrets(rendered)).slice(0, context.limits.maxLogBytes);

  context.log(cfg.level, safeMessage);
  return {
    output: { logged: true, level: cfg.level, message: safeMessage },
    activeOutputPorts: [],
  };
};

const saveResultExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = SaveResultConfigSchema.parse(node.config ?? {});
  const fields = cfg.selectedFields
    .split(',')
    .map((f) => f.trim())
    .filter((f) => f && f !== '*');

  let dataToSave = input;
  if (fields.length > 0 && input !== null && typeof input === 'object' && !Array.isArray(input)) {
    const picked: Record<string, unknown> = {};
    for (const f of fields) {
      picked[f] = getBySafePath(input, f);
    }
    dataToSave = picked;
  }

  const safeData = truncatePayload(redactSecrets(dataToSave), context.limits.maxPayloadBytes);
  context.saveResult?.(cfg.resultName, safeData);

  return {
    output: { saved: true, resultName: cfg.resultName, format: cfg.format, data: safeData },
    activeOutputPorts: [],
  };
};

const GENERATOR_FIRST_NAMES = [
  'Aarav', 'Maya', 'Liam', 'Sophia', 'Noah', 'Zara', 'Ethan', 'Priya',
  'Lucas', 'Ananya', 'Mateo', 'Elena', 'Oliver', 'Nadia', 'Kai', 'Sana',
];
const GENERATOR_LAST_NAMES = [
  'Sharma', 'Patel', 'Chen', 'Garcia', 'Kim', 'Miller', 'Singh', 'Nakamura',
  'Silva', 'Hassan', 'Walker', 'Das', 'Lopez', 'Kowalski', 'Reed', 'Iyer',
];

function formatUtcYyyyMmDd(baseMs: number, addDays: number): string {
  const dt = new Date(baseMs + addDays * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseStartDateUtcMs(raw?: string): number {
  const s = (raw ?? '2025-01-01').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!match) {
    throw new PermanentNodeError(`Invalid startDate "${s}" in Data Generator. Expected YYYY-MM-DD.`);
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(ms)) {
    throw new PermanentNodeError(`Invalid startDate "${s}" in Data Generator.`);
  }
  return ms;
}

const dataGeneratorExecutor: NodeExecutor = async ({ node, context }) => {
  const cfg = DataGeneratorConfigSchema.parse(node.config ?? {});

  let rawFields: unknown;
  try {
    rawFields = JSON.parse(cfg.fieldsJson);
  } catch {
    throw new PermanentNodeError('Invalid JSON in Data Generator fieldsJson.');
  }

  if (!Array.isArray(rawFields) || rawFields.length === 0) {
    throw new PermanentNodeError('Data Generator fieldsJson must be a non-empty JSON array.');
  }

  const fields = rawFields.map((item, idx) => {
    const parsed = DataGeneratorFieldSchema.safeParse(item);
    if (!parsed.success) {
      throw new PermanentNodeError(
        `Invalid field definition at index ${idx}: ${parsed.error.errors.map((e) => e.message).join(', ')}`,
      );
    }
    return parsed.data;
  });

  // Pre-validate date and rotating fields once before looping
  const dateBaseMs = new Map<string, number>();
  for (const f of fields) {
    if (f.type === 'date') {
      dateBaseMs.set(f.name, parseStartDateUtcMs(f.startDate));
    } else if (f.type === 'rotating' && (!f.values || f.values.length === 0)) {
      throw new PermanentNodeError(`Rotating field "${f.name}" requires a non-empty "values" array.`);
    }
  }

  const records: Array<Record<string, unknown>> = [];
  const total = cfg.recordCount;
  const batchSize = cfg.batchSize;

  for (let offset = 0; offset < total; offset += batchSize) {
    if (context.signal.aborted) {
      throw new Error('Execution cancelled during Data Generator batch');
    }

    const end = Math.min(offset + batchSize, total);
    for (let i = offset; i < end; i++) {
      const record: Record<string, unknown> = {};
      for (const f of fields) {
        const start = f.start ?? 1;
        switch (f.type) {
          case 'sequential_id': {
            const num = start + i;
            record[f.name] = f.prefix ? `${f.prefix}${num}` : num;
            break;
          }
          case 'padded_number': {
            const num = start + i;
            const padded = String(num).padStart(f.pad ?? 3, '0');
            record[f.name] = `${f.prefix ?? ''}${padded}`;
            break;
          }
          case 'name': {
            if (f.prefix) {
              const padded = String(start + i).padStart(f.pad ?? 3, '0');
              record[f.name] = `${f.prefix} ${padded}`;
            } else {
              const first = GENERATOR_FIRST_NAMES[i % GENERATOR_FIRST_NAMES.length]!;
              const last =
                GENERATOR_LAST_NAMES[
                  Math.floor(i / GENERATOR_FIRST_NAMES.length) % GENERATOR_LAST_NAMES.length
                ]!;
              const cycle = Math.floor(
                i / (GENERATOR_FIRST_NAMES.length * GENERATOR_LAST_NAMES.length),
              );
              record[f.name] = cycle > 0 ? `${first} ${last} ${cycle + 1}` : `${first} ${last}`;
            }
            break;
          }
          case 'date': {
            const baseMs = dateBaseMs.get(f.name)!;
            record[f.name] = formatUtcYyyyMmDd(baseMs, i * (f.stepDays ?? 1));
            break;
          }
          case 'static': {
            record[f.name] = f.value ?? '';
            break;
          }
          case 'rotating': {
            const vals = f.values!;
            record[f.name] = vals[i % vals.length];
            break;
          }
        }
      }
      records.push(record);
    }

    // Enforce configurable payload limit per batch to protect memory on 8 GB hosts
    const payloadBytes = Buffer.byteLength(JSON.stringify(records), 'utf8');
    if (payloadBytes > context.limits.maxPayloadBytes) {
      throw new PermanentNodeError(
        `Data Generator payload (${payloadBytes} bytes) exceeded configured maxPayloadBytes limit (${context.limits.maxPayloadBytes} bytes) at ${records.length} records.`,
      );
    }
  }

  context.log('info', `Generated ${records.length} deterministic records in batches of ${batchSize}.`);

  const outputKey = cfg.outputKey.trim();
  const output = outputKey
    ? { [outputKey]: records, count: records.length, batchSize }
    : records;

  return {
    output,
    activeOutputPorts: ['out'],
    metadata: { generatedCount: records.length, batchSize },
  };
};

const COMMON_ARRAY_KEYS = [
  'records',
  'rows',
  'values',
  'items',
  'commits',
  'issues',
  'pullRequests',
  'repositories',
  'messages',
  'matches',
];

function extractArrayForAssertion(input: unknown, arrayPath: string): unknown[] | null {
  if (arrayPath) {
    const resolved = getBySafePath(input, arrayPath);
    return Array.isArray(resolved) ? resolved : null;
  }
  if (Array.isArray(input)) return input;
  if (input !== null && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const key of COMMON_ARRAY_KEYS) {
      if (Array.isArray(obj[key])) {
        return obj[key] as unknown[];
      }
    }
  }
  return null;
}

const assertDataExecutor: NodeExecutor = async ({ node, input, context }) => {
  const cfg = AssertDataConfigSchema.parse(node.config ?? {});
  const violations: string[] = [];

  const arr = extractArrayForAssertion(input, cfg.arrayPath.trim());
  if (!arr) {
    violations.push('Input data is not an array and no array field was found.');
  } else {
    if (cfg.expectedCount >= 0 && arr.length !== cfg.expectedCount) {
      violations.push(`Expected exactly ${cfg.expectedCount} records, got ${arr.length}.`);
    }
    if (cfg.minCount >= 0 && arr.length < cfg.minCount) {
      violations.push(`Expected at least ${cfg.minCount} records, got ${arr.length}.`);
    }

    const reqFields = cfg.requiredFields
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    if (reqFields.length > 0) {
      let missingReported = 0;
      for (let i = 0; i < arr.length && missingReported < 5; i++) {
        const item = arr[i];
        if (item === null || typeof item !== 'object') {
          violations.push(`Record at index ${i} is not an object.`);
          missingReported++;
          continue;
        }
        for (const field of reqFields) {
          const val = getBySafePath(item, field);
          if (val === undefined || val === null || String(val).trim() === '') {
            violations.push(`Missing required field "${field}" at record index ${i}.`);
            missingReported++;
            if (missingReported >= 5) break;
          }
        }
      }
    }

    if (cfg.uniqueField) {
      const seen = new Set<string>();
      let dupReported = 0;
      for (let i = 0; i < arr.length && dupReported < 5; i++) {
        const item = arr[i];
        const val = item && typeof item === 'object' ? getBySafePath(item, cfg.uniqueField) : undefined;
        if (val === undefined || val === null || String(val).trim() === '') {
          violations.push(`Missing uniqueField "${cfg.uniqueField}" at record index ${i}.`);
          dupReported++;
          continue;
        }
        const key = String(val);
        if (seen.has(key)) {
          violations.push(`Duplicate value "${key}" for uniqueField "${cfg.uniqueField}" at index ${i}.`);
          dupReported++;
        } else {
          seen.add(key);
        }
      }
    }
  }

  const checkedCount = arr ? arr.length : 0;
  if (violations.length > 0) {
    const summary = violations.slice(0, 5).join(' ');
    context.log('warn', `Assert / Validate Data failed: ${summary}`);
    if (cfg.failOnViolation) {
      throw new PermanentNodeError(`Data assertion failed: ${summary}`);
    }
    return {
      output: { passed: false, count: checkedCount, violations, data: input },
      activeOutputPorts: ['out'],
      metadata: { assertionPassed: false, checkedCount, violationCount: violations.length },
    };
  }

  context.log('info', `Assert / Validate Data passed (${checkedCount} records validated).`);
  return {
    output: input,
    activeOutputPorts: ['out'],
    metadata: { assertionPassed: true, checkedCount, violationCount: 0 },
  };
};

export const EXECUTOR_REGISTRY: Record<string, NodeExecutor> = {
  manual_trigger: manualTriggerExecutor,
  schedule_trigger: scheduleTriggerExecutor,
  webhook_trigger: webhookTriggerExecutor,
  http_request: httpRequestExecutor,
  data_transform: dataTransformExecutor,
  json_parser: jsonParserExecutor,
  ai_text_processor: aiTextProcessorExecutor,
  if_else: ifElseExecutor,
  filter: filterExecutor,
  delay: delayExecutor,
  console_output: consoleOutputExecutor,
  save_result: saveResultExecutor,
  data_generator: dataGeneratorExecutor,
  assert_data: assertDataExecutor,
};

export function getNodeExecutor(type: string): NodeExecutor | undefined {
  if (EXECUTOR_REGISTRY[type]) {
    return EXECUTOR_REGISTRY[type];
  }
  if (isIntegrationNodeType(type)) {
    return async ({ node, input, context }) => {
      const scope = buildScope(input, context);
      return executeIntegrationNode(
        type,
        node.credentialId,
        node.config ?? {},
        scope,
        context,
      );
    };
  }
  return undefined;
}

export type { NodeExecutorResult };

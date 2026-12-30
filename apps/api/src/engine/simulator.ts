import {
  getKnownUpstreamSample,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@flowforge/shared';
import { getNodeExecutor } from './executors.js';
import { resolveExpressionValue, type ExpressionScope } from './expressions.js';
import { redactSecrets } from './redact.js';
import { DEFAULT_EXECUTION_LIMITS, type NodeExecutionContext } from './types.js';
import { selfHealWorkflow, type SelfHealFix } from '../services/self-healer.js';

export interface SimulatedNodeResult {
  nodeId: string;
  nodeType: string;
  label: string;
  status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
  durationMs: number;
  sideEffectPrevented?: string;
  input: unknown;
  output: unknown;
  errorMessage?: string;
  warnings: string[];
}

export interface SimulationRecordMetrics {
  generated: number | null;
  processed: number | null;
  wouldWrite: number | null;
  mockReadback: number | null;
}

export interface WorkflowSimulationResult {
  isSimulation: true;
  status: 'SUCCESS' | 'FAILED';
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  expectedRecordCount: number | null;
  recordMetrics: SimulationRecordMetrics;
  validationFailures: string[];
  warnings: string[];
  emptyPayloadWarning: string | null;
  estimatedDurationMs: number;
  actualApiCalls: number;
  estimatedApiCalls: number;
  estimatedAiTokens: number;
  nodeResults: SimulatedNodeResult[];
  finalOutput: unknown;
  selfHealing?: {
    healed: boolean;
    fixCount: number;
    summary: string;
    fixes: SelfHealFix[];
    graph: WorkflowGraph;
  };
}

const DETERMINISTIC_CORE_TYPES = new Set([
  'manual_trigger',
  'schedule_trigger',
  'webhook_trigger',
  'data_generator',
  'data_transform',
  'json_parser',
  'if_else',
  'filter',
  'assert_data',
  'console_output',
  'save_result',
]);

function extractArrayFromPayload(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const k of ['records', 'rows', 'values', 'commits', 'issues', 'pullRequests', 'items']) {
      if (Array.isArray(obj[k])) return obj[k] as unknown[];
    }
    if (Object.keys(obj).length > 0) return [obj];
  }
  return [];
}

function countRecordsInPayload(payload: unknown): number | null {
  if (Array.isArray(payload)) return payload.length;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const k of ['records', 'rows', 'values', 'commits', 'issues', 'pullRequests', 'items']) {
      if (Array.isArray(obj[k])) return (obj[k] as unknown[]).length;
    }
    if (typeof obj.count === 'number') return obj.count;
    if (typeof obj.wouldWriteRows === 'number') return obj.wouldWriteRows;
  }
  return null;
}

function buildSimulatedExternalResult(
  node: WorkflowNode,
  input: unknown,
  scope: ExpressionScope,
  simulatedSheetsBuffer: Map<string, unknown[]>,
  mockOverride?: unknown,
): {
  output: unknown;
  sideEffectPrevented?: string;
  estimatedMs: number;
  apiCalls: number;
  aiTokens: number;
  warnings: string[];
} {
  const cfg = (node.config ?? {}) as Record<string, unknown>;
  const warnings: string[] = [];

  if (mockOverride !== undefined) {
    return {
      output: mockOverride,
      sideEffectPrevented: `mocked:${node.type}`,
      estimatedMs: 120,
      apiCalls: 1,
      aiTokens: node.type === 'ai_text_processor' ? 450 : 0,
      warnings,
    };
  }

  if (node.type === 'ai_text_processor') {
    const promptLen = String(cfg.prompt ?? '').length;
    const inputLen = JSON.stringify(input ?? {}).length;
    const estTokens = Math.min(Number(cfg.maxOutputTokens ?? 1024), Math.max(120, Math.round((promptLen + inputLen) / 4) + 250));
    return {
      output: {
        text: JSON.stringify({
          records: [{ id: 'sim-1', summary: 'Simulated AI response (dry-run)' }],
        }),
        model: String(cfg.model ?? 'gemini-2.5-flash'),
        finishReason: 'STOP',
        simulated: true,
      },
      sideEffectPrevented: 'external_ai_call',
      estimatedMs: 850,
      apiCalls: 1,
      aiTokens: estTokens,
      warnings,
    };
  }

  if (node.type === 'google_sheets_append_rows' || node.type === 'google_sheets_update_rows') {
    const rawValuesExpr = String(cfg.valuesJson ?? '{{input}}');
    const resolved = rawValuesExpr.includes('{{')
      ? resolveExpressionValue(rawValuesExpr, scope)
      : (() => {
          try {
            return JSON.parse(rawValuesExpr);
          } catch {
            return null;
          }
        })();

    const rowsToWrite = extractArrayFromPayload(resolved);
    const count = rowsToWrite.length;
    if (count === 0) {
      warnings.push('Resolved valuesJson is empty (0 rows would be written).');
    } else {
      const sheetKey = String(cfg.spreadsheetIdOrUrl ?? '').trim() || '__default__';
      const existing = simulatedSheetsBuffer.get(sheetKey) ?? [];
      const nextRows = existing.concat(rowsToWrite);
      simulatedSheetsBuffer.set(sheetKey, nextRows);
      simulatedSheetsBuffer.set('__latest__', nextRows);
    }

    return {
      output: {
        simulated: true,
        sideEffectPrevented: 'google_sheets_write',
        spreadsheetId: String(cfg.spreadsheetIdOrUrl ?? ''),
        range: String(cfg.range ?? ''),
        wouldWriteRows: count,
        dedupeKeyField: String(cfg.dedupeKeyField ?? ''),
        metrics: {
          fetched: count,
          processed: count,
          inserted: count,
          skipped: 0,
          failed: 0,
        },
      },
      sideEffectPrevented: 'google_sheets_write',
      estimatedMs: 420 + count * 2,
      apiCalls: 2,
      aiTokens: 0,
      warnings,
    };
  }

  if (node.type === 'gmail_send_message' || node.type === 'gmail_create_draft') {
    return {
      output: {
        simulated: true,
        sideEffectPrevented: 'gmail_email',
        to: String(cfg.to ?? ''),
        subject: String(cfg.subject ?? ''),
        status: 'DRY_RUN_SKIPPED',
      },
      sideEffectPrevented: 'gmail_email',
      estimatedMs: 350,
      apiCalls: 1,
      aiTokens: 0,
      warnings,
    };
  }

  if (node.type === 'telegram_send_message') {
    return {
      output: {
        simulated: true,
        sideEffectPrevented: 'telegram_message',
        chatId: String(cfg.chatId ?? ''),
        status: 'DRY_RUN_SKIPPED',
      },
      sideEffectPrevented: 'telegram_message',
      estimatedMs: 300,
      apiCalls: 1,
      aiTokens: 0,
      warnings,
    };
  }

  if (node.type.startsWith('github_create_') || node.type.startsWith('github_comment_')) {
    return {
      output: {
        simulated: true,
        sideEffectPrevented: 'github_mutation',
        owner: String(cfg.owner ?? ''),
        repo: String(cfg.repo ?? ''),
        status: 'DRY_RUN_SKIPPED',
      },
      sideEffectPrevented: 'github_mutation',
      estimatedMs: 400,
      apiCalls: 1,
      aiTokens: 0,
      warnings,
    };
  }

  if (node.type === 'google_sheets_get_rows' || node.type === 'google_sheets_find_rows') {
    const sheetKey = String(cfg.spreadsheetIdOrUrl ?? '').trim() || '__default__';
    const buffered = simulatedSheetsBuffer.get(sheetKey) ?? simulatedSheetsBuffer.get('__latest__');
    if (buffered && buffered.length > 0) {
      const maxRows = Math.max(1, Number(cfg.maxRows ?? 500) || 500);
      const sliced = buffered.slice(0, maxRows);
      const firstObj = sliced.find((r) => r && typeof r === 'object' && !Array.isArray(r)) as
        | Record<string, unknown>
        | undefined;
      const headers = firstObj ? Object.keys(firstObj) : [];
      return {
        output: {
          rows: sliced,
          headers,
          count: sliced.length,
          simulated: true,
          source: 'simulated_write_buffer',
          metrics: { fetched: sliced.length },
        },
        sideEffectPrevented: 'google_sheets_read',
        estimatedMs: 280,
        apiCalls: 1,
        aiTokens: 0,
        warnings,
      };
    }
  }

  // Read-only external / HTTP nodes
  const knownSample = getKnownUpstreamSample(node.type);
  return {
    output:
      knownSample && Object.keys(knownSample as object).length > 0
        ? { ...(knownSample as object), simulated: true }
        : { status: 200, body: { ok: true, simulated: true }, simulated: true },
    sideEffectPrevented: 'external_api_request',
    estimatedMs: 320,
    apiCalls: 1,
    aiTokens: 0,
    warnings,
  };
}

export async function simulateWorkflowDag(params: {
  graph: WorkflowGraph;
  sampleInput?: unknown;
  mockOverrides?: Record<string, unknown>;
  limits?: Partial<typeof DEFAULT_EXECUTION_LIMITS>;
}): Promise<WorkflowSimulationResult> {
  const { sampleInput = {}, mockOverrides = {} } = params;
  const startedAt = new Date().toISOString();
  const t0 = performance.now();

  const healed = selfHealWorkflow(params.graph);
  const graph = healed.graph;
  const validation = healed.validation;
  const validationErrors = validation.issues
    .filter((i) => i.severity === 'error')
    .map((i) => i.message);

  // Build topological order
  const nodeMap = new Map<string, WorkflowNode>(graph.nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const outgoing = new Map<string, WorkflowEdge[]>();
  const incoming = new Map<string, WorkflowEdge[]>();

  for (const n of graph.nodes) {
    inDegree.set(n.id, 0);
    outgoing.set(n.id, []);
    incoming.set(n.id, []);
  }
  for (const e of graph.edges) {
    if (!nodeMap.has(e.source) || !nodeMap.has(e.target)) continue;
    outgoing.get(e.source)!.push(e);
    incoming.get(e.target)!.push(e);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const topoOrder: string[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    topoOrder.push(id);
    for (const e of outgoing.get(id) ?? []) {
      const next = (inDegree.get(e.target) ?? 0) - 1;
      inDegree.set(e.target, next);
      if (next === 0) queue.push(e.target);
    }
  }

  const nodeOutputs: Record<string, unknown> = {};
  const simulatedSheetsBuffer = new Map<string, unknown[]>();
  const activeEdges = new Set<string>();
  const nodeResults: SimulatedNodeResult[] = [];
  const validationFailures: string[] = [...validationErrors];
  const simWarnings: string[] = [];
  let estimatedDurationMs = 0;
  let estimatedApiCalls = 0;
  let estimatedAiTokens = 0;
  const recordMetrics: SimulationRecordMetrics = {
    generated: null,
    processed: null,
    wouldWrite: null,
    mockReadback: null,
  };
  let hasFailed = false;
  let finalOutput: unknown = null;

  const controller = new AbortController();
  const limits = { ...DEFAULT_EXECUTION_LIMITS, ...params.limits };

  for (const nodeId of topoOrder) {
    const node = nodeMap.get(nodeId)!;
    const inEdges = incoming.get(nodeId) ?? [];
    const isRoot = inEdges.length === 0;
    const hasActiveIncoming = isRoot || inEdges.some((e) => activeEdges.has(e.id));

    if (!hasActiveIncoming || hasFailed) {
      nodeResults.push({
        nodeId: node.id,
        nodeType: node.type,
        label: node.label,
        status: 'SKIPPED',
        durationMs: 0,
        input: null,
        output: null,
        warnings: [hasFailed ? 'Skipped due to upstream failure.' : 'Branch not activated.'],
      });
      continue;
    }

    let nodeInput: unknown = sampleInput;
    if (inEdges.length === 1) {
      nodeInput = nodeOutputs[inEdges[0]!.source] ?? sampleInput;
    } else if (inEdges.length > 1) {
      const merged: Record<string, unknown> = {};
      for (const e of inEdges) {
        if (activeEdges.has(e.id)) {
          merged[e.source] = nodeOutputs[e.source];
        }
      }
      nodeInput = merged;
    }

    const scope: ExpressionScope = {
      input: nodeInput,
      nodes: Object.fromEntries(
        Object.entries(nodeOutputs).map(([k, v]) => [k, { output: v }]),
      ),
      execution: {
        id: 'simulation',
        startedAt,
        workflowId: 'simulation',
        triggerType: 'SIMULATION',
      },
    };

    const nt0 = performance.now();
    try {
      if (node.type === 'delay') {
        const out = nodeInput;
        nodeOutputs[node.id] = out;
        for (const e of outgoing.get(node.id) ?? []) activeEdges.add(e.id);
        nodeResults.push({
          nodeId: node.id,
          nodeType: node.type,
          label: node.label,
          status: 'SUCCESS',
          durationMs: 1,
          sideEffectPrevented: 'delay_skipped_in_dry_run',
          input: redactSecrets(nodeInput),
          output: redactSecrets(out),
          warnings: ['Delay skipped in simulation mode.'],
        });
        estimatedDurationMs += 50;
        continue;
      }

      if (DETERMINISTIC_CORE_TYPES.has(node.type) && mockOverrides[node.id] === undefined) {
        const exec = getNodeExecutor(node.type);
        if (!exec) {
          throw new Error(`No executor registered for "${node.type}".`);
        }

        const ctx: NodeExecutionContext = {
          executionId: 'simulation',
          workflowId: 'simulation',
          workspaceId: 'simulation',
          workflowStartedAt: startedAt,
          triggerType: 'SIMULATION',
          signal: controller.signal,
          limits,
          nodeOutputs,
          getCredential: async () => '',
          log: () => {},
        };

        const res = await exec({
          node,
          input: nodeInput,
          context: ctx,
        });
        const dur = Number((performance.now() - nt0).toFixed(2));
        nodeOutputs[node.id] = res.output;
        finalOutput = res.output;

        const cnt = countRecordsInPayload(res.output);
        if (cnt !== null) {
          if (node.type === 'data_generator') {
            recordMetrics.generated = cnt;
          } else if (
            node.type === 'data_transform' ||
            node.type === 'assert_data' ||
            node.type === 'filter' ||
            node.type === 'json_parser'
          ) {
            recordMetrics.processed = cnt;
          }
        }

        const activePorts = new Set(res.activeOutputPorts ?? ['out']);
        for (const e of outgoing.get(node.id) ?? []) {
          if (activePorts.has(e.sourceHandle ?? 'out')) {
            activeEdges.add(e.id);
          }
        }

        nodeResults.push({
          nodeId: node.id,
          nodeType: node.type,
          label: node.label,
          status: 'SUCCESS',
          durationMs: dur,
          input: redactSecrets(nodeInput),
          output: redactSecrets(res.output),
          warnings: [],
        });
        estimatedDurationMs += Math.max(5, Math.round(dur));
      } else {
        const simRes = buildSimulatedExternalResult(
          node,
          nodeInput,
          scope,
          simulatedSheetsBuffer,
          mockOverrides[node.id],
        );
        const dur = Number((performance.now() - nt0).toFixed(2));
        nodeOutputs[node.id] = simRes.output;
        finalOutput = simRes.output;

        const cnt = countRecordsInPayload(simRes.output);
        if (cnt !== null) {
          if (node.type === 'google_sheets_append_rows' || node.type === 'google_sheets_update_rows') {
            recordMetrics.wouldWrite = cnt;
          } else if (node.type === 'google_sheets_get_rows' || node.type === 'google_sheets_find_rows') {
            recordMetrics.mockReadback = cnt;
          } else if (recordMetrics.processed === null) {
            recordMetrics.processed = cnt;
          }
        }

        for (const e of outgoing.get(node.id) ?? []) activeEdges.add(e.id);

        const nodeWarnings = [...simRes.warnings];
        if (
          mockOverrides[node.id] === undefined &&
          !nodeWarnings.some((w) => w.toLowerCase().includes('dry-run'))
        ) {
          nodeWarnings.push(
            `Dry-run simulation skipped live "${node.type}" call — returned sample output without hitting external APIs.`,
          );
        }

        nodeResults.push({
          nodeId: node.id,
          nodeType: node.type,
          label: node.label,
          status: 'SUCCESS',
          durationMs: dur,
          sideEffectPrevented: simRes.sideEffectPrevented,
          input: redactSecrets(nodeInput),
          output: redactSecrets(simRes.output),
          warnings: nodeWarnings,
        });
        estimatedDurationMs += simRes.estimatedMs;
        estimatedApiCalls += simRes.apiCalls;
        estimatedAiTokens += simRes.aiTokens;
      }
    } catch (err) {
      const dur = Number((performance.now() - nt0).toFixed(2));
      const msg = (err as Error).message || 'Node simulation failed.';
      hasFailed = true;
      validationFailures.push(`${node.label}: ${msg}`);
      nodeResults.push({
        nodeId: node.id,
        nodeType: node.type,
        label: node.label,
        status: 'FAILED',
        durationMs: dur,
        input: redactSecrets(nodeInput),
        output: null,
        errorMessage: msg,
        warnings: [],
      });
    }
  }

  const expectedRecordCount =
    recordMetrics.wouldWrite ??
    recordMetrics.generated ??
    recordMetrics.processed ??
    recordMetrics.mockReadback;

  const isTriggerInputEmpty =
    sampleInput === undefined ||
    sampleInput === null ||
    (typeof sampleInput === 'object' && !Array.isArray(sampleInput) && Object.keys(sampleInput).length === 0);
  const manualOrWebhookRoot = graph.nodes.find(
    (n) => n.type === 'manual_trigger' || n.type === 'webhook_trigger',
  );
  let hasNonEmptyNodeSample = false;
  if (manualOrWebhookRoot && manualOrWebhookRoot.type === 'manual_trigger') {
    try {
      const parsedRootSample = JSON.parse(
        String((manualOrWebhookRoot.config as { sampleInputJson?: string })?.sampleInputJson ?? '{}'),
      );
      hasNonEmptyNodeSample =
        parsedRootSample &&
        typeof parsedRootSample === 'object' &&
        (Array.isArray(parsedRootSample)
          ? parsedRootSample.length > 0
          : Object.keys(parsedRootSample).length > 0);
    } catch {
      hasNonEmptyNodeSample = false;
    }
  }

  const simulatedExternalActions = nodeResults.filter(
    (nr) => nr.sideEffectPrevented && nr.status === 'SUCCESS',
  );
  let emptyPayloadWarning: string | null = null;
  if (
    isTriggerInputEmpty &&
    !hasNonEmptyNodeSample &&
    recordMetrics.generated === null &&
    simulatedExternalActions.length > 0
  ) {
    emptyPayloadWarning = `Dry-run ran with an empty trigger sample payload ({}): ${simulatedExternalActions.length} external action step(s) did not execute against live APIs and returned simulated mock data.`;
    simWarnings.push(emptyPayloadWarning);
  }
  for (const nr of nodeResults) {
    for (const w of nr.warnings) {
      if (!simWarnings.includes(w)) simWarnings.push(w);
    }
  }

  return {
    isSimulation: true,
    status: hasFailed || validationErrors.length > 0 ? 'FAILED' : 'SUCCESS',
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Number((performance.now() - t0).toFixed(2)),
    expectedRecordCount,
    recordMetrics,
    validationFailures,
    warnings: simWarnings,
    emptyPayloadWarning,
    estimatedDurationMs,
    actualApiCalls: 0,
    estimatedApiCalls,
    estimatedAiTokens,
    nodeResults,
    finalOutput: redactSecrets(finalOutput),
    selfHealing: {
      healed: healed.healed,
      fixCount: healed.fixCount,
      summary: healed.summary,
      fixes: healed.fixes,
      graph: healed.graph,
    },
  };
}

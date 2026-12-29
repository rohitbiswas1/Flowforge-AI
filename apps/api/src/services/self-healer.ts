import {
  getKnownUpstreamSample,
  getNodeDefinition,
  isUnsafePathSyntax,
  validateWorkflowGraph,
  type GraphValidationResult,
  type WorkflowEdge,
  type WorkflowGraph,
  type WorkflowNode,
} from '@flowforge/shared';

export interface SelfHealFix {
  issueCode: string;
  nodeId?: string;
  nodeLabel?: string;
  rootCause: string;
  description: string;
  before?: unknown;
  after?: unknown;
}

export interface SelfHealingResult {
  healed: boolean;
  fixCount: number;
  summary: string;
  fixes: SelfHealFix[];
  graph: WorkflowGraph;
  validation: GraphValidationResult;
}

export type HealableWorkflowGraph = Omit<WorkflowGraph, 'privacyMode'> & {
  privacyMode?: boolean;
};

const KNOWN_ARRAY_OUTPUT_FIELD: Record<string, string> = {
  github_list_repositories: 'repositories',
  github_list_issues: 'issues',
  github_list_pull_requests: 'pullRequests',
  github_list_commits: 'commits',
  gmail_search_messages: 'messages',
  google_sheets_get_rows: 'rows',
  google_sheets_find_rows: 'matches',
  data_generator: 'records',
};

const SHEET_RANGE_REGEX = /^('[^']+'!|[^!\s]+!)?[A-Z]{1,3}\d*(:[A-Z]{1,3}\d*)?$/i;

const FIELD_ALIASES: Record<string, string[]> = {
  html_url: ['url', 'link', 'issue_link', 'issuelink', 'apply_link', 'htmlurl'],
  htmlUrl: ['url', 'link', 'html_url'],
  created_at: ['created', 'createdat', 'created_date', 'date', 'timestamp'],
  createdAt: ['created', 'created_at', 'date'],
  date: ['created_at', 'createdAt', 'timestamp'],
  author: ['user', 'creator', 'login', 'author_name'],
  sha: ['id', 'commit_id', 'hash'],
  number: ['issue_number', 'id'],
  title: ['name', 'subject', 'summary'],
  state: ['status'],
};

function formatSelfHealSummary(fixCount: number): string {
  if (fixCount <= 0) return '';
  if (fixCount === 1) return 'Fixed 1 issue automatically';
  return `Fixed ${fixCount} issues automatically`;
}

function stripUnsafePathSyntax(raw: string): string {
  return raw
    .trim()
    .replace(/^\{\{\s*(?:input\.)?([^}]+?)\s*\}\}$/, '$1')
    .replace(/^\$\./, '')
    .trim();
}

export function quoteSheetRangeIfNeeded(range: string): string {
  const trimmed = range.trim();
  const bangIdx = trimmed.indexOf('!');
  if (bangIdx <= 0) return trimmed;
  const tabPart = trimmed.slice(0, bangIdx).trim();
  const cellPart = trimmed.slice(bangIdx + 1).trim() || 'A:Z';
  if (/\s/.test(tabPart) && !(tabPart.startsWith("'") && tabPart.endsWith("'"))) {
    const escaped = tabPart.replace(/'/g, "''");
    return `'${escaped}'!${cellPart}`;
  }
  return `${tabPart}!${cellPart}`;
}

function resolveFieldAlias(candidate: string, availableFields: Set<string>): string | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;
  if (availableFields.has(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  for (const field of availableFields) {
    if (field.toLowerCase() === lower) return field;
  }

  for (const [realField, aliases] of Object.entries(FIELD_ALIASES)) {
    if (availableFields.has(realField) && aliases.includes(lower)) {
      return realField;
    }
  }
  return null;
}

function pickBestUniqueField(availableFields: Set<string>): string | null {
  for (const preferred of ['html_url', 'sha', 'id', 'number', 'htmlUrl', 'Apply Link', 'title', 'Name']) {
    if (availableFields.has(preferred)) return preferred;
  }
  const first = availableFields.values().next();
  return first.done ? null : first.value;
}

function cloneGraph(graph: WorkflowGraph): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((n) => ({
      ...n,
      position: { ...n.position },
      config: { ...(n.config ?? {}) },
    })),
    edges: graph.edges.map((e) => ({ ...e })),
  };
}

/**
 * Automatically detects configuration, mapping, and structural mistakes in a workflow graph,
 * repairs them based on root cause, and re-validates the resulting graph.
 */
export function selfHealWorkflow(inputGraph: HealableWorkflowGraph): SelfHealingResult {
  const graph = cloneGraph({
    ...inputGraph,
    privacyMode: inputGraph.privacyMode ?? false,
  });
  const fixes: SelfHealFix[] = [];

  const recordFix = (fix: SelfHealFix) => {
    fixes.push(fix);
  };

  // 1. Clean up duplicate/self-loop/dangling edges
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const seenEdgeIds = new Set<string>();
  const seenEdgeSigs = new Set<string>();
  const cleanedEdges: WorkflowEdge[] = [];

  for (const edge of graph.edges) {
    if (edge.source === edge.target) {
      recordFix({
        issueCode: 'SELF_LOOP',
        nodeId: edge.source,
        rootCause: 'Node was connected to itself, creating an invalid self-loop.',
        description: `Removed self-loop edge on node "${edge.source}"`,
        before: `${edge.source} -> ${edge.target}`,
        after: 'removed',
      });
      continue;
    }
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      recordFix({
        issueCode: 'DANGLING_EDGE',
        rootCause: 'Edge referenced a missing source or target node.',
        description: `Removed broken connection "${edge.id}"`,
        before: `${edge.source} -> ${edge.target}`,
        after: 'removed',
      });
      continue;
    }
    const sig = `${edge.source}:${edge.sourceHandle ?? 'out'}->${edge.target}:${edge.targetHandle ?? 'in'}`;
    if (seenEdgeSigs.has(sig)) {
      recordFix({
        issueCode: 'DUPLICATE_EDGE',
        nodeId: edge.target,
        rootCause: 'Duplicate connection existed between the same two node ports.',
        description: `Removed duplicate connection between "${edge.source}" and "${edge.target}"`,
        before: sig,
        after: 'deduplicated',
      });
      continue;
    }
    seenEdgeSigs.add(sig);

    let edgeId = edge.id;
    if (seenEdgeIds.has(edgeId)) {
      const prevId = edgeId;
      edgeId = `${edge.source}_${edge.target}_${cleanedEdges.length + 1}`;
      recordFix({
        issueCode: 'DUPLICATE_EDGE_ID',
        rootCause: 'Two edges shared the same ID.',
        description: `Assigned unique ID "${edgeId}" to connection`,
        before: prevId,
        after: edgeId,
      });
    }
    seenEdgeIds.add(edgeId);
    cleanedEdges.push({ ...edge, id: edgeId });
  }
  graph.edges = cleanedEdges;

  // Helper to rebuild lookup maps after structural edits
  const buildMaps = () => {
    const nodeMap = new Map<string, WorkflowNode>(graph.nodes.map((n) => [n.id, n]));
    const incomingByTarget = new Map<string, string[]>();
    const outgoingBySource = new Map<string, string[]>();
    for (const edge of graph.edges) {
      const inList = incomingByTarget.get(edge.target) ?? [];
      inList.push(edge.source);
      incomingByTarget.set(edge.target, inList);

      const outList = outgoingBySource.get(edge.source) ?? [];
      outList.push(edge.target);
      outgoingBySource.set(edge.source, outList);
    }
    return { nodeMap, incomingByTarget, outgoingBySource };
  };

  // 2. Wire google_sheets_create_spreadsheet or remove redundant create nodes
  {
    const { nodeMap, incomingByTarget, outgoingBySource } = buildMaps();
    const redundantCreateIds = new Set<string>();
    for (const node of graph.nodes) {
      if (node.type !== 'google_sheets_create_spreadsheet') continue;
      const targets = (outgoingBySource.get(node.id) ?? [])
        .map((id) => nodeMap.get(id))
        .filter((n): n is WorkflowNode => Boolean(n));
      const appendTargets = targets.filter(
        (t) =>
          t.type === 'google_sheets_append_rows' ||
          t.type === 'google_sheets_update_rows',
      );
      if (appendTargets.length === 0) continue;

      for (const appNode of appendTargets) {
        const appCfg = (appNode.config ?? {}) as Record<string, unknown>;
        const existingSheetId = String(appCfg.spreadsheetIdOrUrl ?? '').trim();
        const isPlaceholder =
          !existingSheetId ||
          /^(your_|placeholder|spreadsheet[_-]?id|<)/i.test(existingSheetId);

        const isDynamicExpr = existingSheetId.includes('{{');
        if (isPlaceholder) {
          const expr = `{{nodes.${node.id}.spreadsheetId}}`;
          appCfg.spreadsheetIdOrUrl = expr;
          appNode.config = appCfg;
          recordFix({
            issueCode: 'MISSING_SPREADSHEET_ID',
            nodeId: appNode.id,
            nodeLabel: appNode.label,
            rootCause: `"${appNode.label}" did not reference the spreadsheetId created by "${node.label}".`,
            description: `Wired "${appNode.label}" spreadsheetIdOrUrl to ${expr}`,
            before: existingSheetId || '(empty)',
            after: expr,
          });
        } else if (!isDynamicExpr && targets.length === 1) {
          // Appending to an existing spreadsheet -> create node is redundant
          redundantCreateIds.add(node.id);
          const prevSources = incomingByTarget.get(node.id) ?? [];
          graph.edges = graph.edges.filter(
            (e) => e.source !== node.id && e.target !== node.id,
          );
          for (const srcId of prevSources) {
            if (!graph.edges.some((e) => e.source === srcId && e.target === appNode.id)) {
              graph.edges.push({
                id: `edge_${srcId}_${appNode.id}`,
                source: srcId,
                target: appNode.id,
                sourceHandle: 'out',
                targetHandle: 'in',
              });
            }
          }
          recordFix({
            issueCode: 'REDUNDANT_CREATE_SPREADSHEET',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `"${appNode.label}" already targets an existing spreadsheet, making "${node.label}" redundant.`,
            description: `Removed redundant "${node.label}" node and connected upstream directly to "${appNode.label}"`,
            before: node.label,
            after: 'removed',
          });
        }
      }
    }
    if (redundantCreateIds.size > 0) {
      graph.nodes = graph.nodes.filter((n) => !redundantCreateIds.has(n.id));
    }
  }

  const { nodeMap, incomingByTarget } = buildMaps();

  const getUpstreamSchema = (startNodeId: string) => {
    const visited = new Set<string>();
    const queue = [...(incomingByTarget.get(startNodeId) ?? [])];
    while (queue.length > 0) {
      const upId = queue.shift()!;
      if (visited.has(upId)) continue;
      visited.add(upId);
      const up = nodeMap.get(upId);
      if (!up) continue;

      if (up.type === 'data_transform') {
        try {
          const mappings = JSON.parse(String((up.config as { mappingsJson?: string })?.mappingsJson ?? '{}'));
          if (mappings && typeof mappings === 'object' && !Array.isArray(mappings)) {
            const keys = Object.keys(mappings as Record<string, unknown>);
            if (keys.length > 0) {
              return { arrayField: undefined as string | undefined, itemFields: new Set(keys), rootFields: new Set(keys) };
            }
          }
        } catch {
          // fall through
        }
      }

      if (up.type === 'data_generator') {
        try {
          const fields = JSON.parse(String((up.config as { fieldsJson?: string })?.fieldsJson ?? '[]'));
          if (Array.isArray(fields) && fields.length > 0) {
            const itemFields = new Set(
              fields.map((f) => String((f as { name?: string })?.name ?? '').trim()).filter(Boolean),
            );
            return { arrayField: 'records', itemFields, rootFields: new Set(['records', 'count', 'batchSize']) };
          }
        } catch {
          // fall through
        }
      }

      const sample = getKnownUpstreamSample(up.type);
      if (sample && typeof sample === 'object' && !Array.isArray(sample)) {
        const rec = sample as Record<string, unknown>;
        const rootFields = new Set(Object.keys(rec));
        const arrayField = KNOWN_ARRAY_OUTPUT_FIELD[up.type];
        const arrVal = arrayField ? rec[arrayField] : undefined;
        if (Array.isArray(arrVal) && arrVal[0] && typeof arrVal[0] === 'object') {
          return {
            arrayField,
            itemFields: new Set(Object.keys(arrVal[0] as Record<string, unknown>)),
            rootFields,
          };
        }
        if (rootFields.size > 0 && up.type !== 'google_sheets_create_spreadsheet') {
          return { arrayField: undefined as string | undefined, itemFields: rootFields, rootFields };
        }
      }

      if (up.type === 'assert_data' || up.type === 'delay' || up.type === 'filter') {
        for (const prevId of incomingByTarget.get(up.id) ?? []) {
          queue.push(prevId);
        }
      }
    }
    return null;
  };

  // 3. Per-node config, schema default, and root-cause repairs
  for (const node of graph.nodes) {
    const def = getNodeDefinition(node.type);
    if (!def) continue;

    const cfg = (node.config ?? {}) as Record<string, unknown>;

    // Ensure node category matches definition
    if (node.category !== def.category) {
      const prevCat = node.category;
      node.category = def.category;
      recordFix({
        issueCode: 'INVALID_NODE_CATEGORY',
        nodeId: node.id,
        nodeLabel: node.label,
        rootCause: `Node category "${prevCat}" did not match "${def.category}".`,
        description: `Updated "${node.label}" category to ${def.category}`,
        before: prevCat,
        after: def.category,
      });
    }

    // Merge missing defaultConfig keys if config fails schema validation
    const preCheck = def.configSchema.safeParse(cfg);
    if (!preCheck.success && def.defaultConfig) {
      const merged = { ...def.defaultConfig, ...cfg };
      if (node.type === 'http_request' && typeof merged.method === 'string') {
        merged.method = merged.method.toUpperCase();
      }
      if (node.type === 'schedule_trigger' && (!merged.cronExpression || String(merged.cronExpression).trim() === '')) {
        merged.cronExpression = '0 9 * * *';
      }
      const postCheck = def.configSchema.safeParse(merged);
      if (postCheck.success) {
        node.config = postCheck.data as Record<string, unknown>;
        recordFix({
          issueCode: 'INVALID_NODE_CONFIG',
          nodeId: node.id,
          nodeLabel: node.label,
          rootCause: 'Node configuration was missing required defaults or had invalid casing.',
          description: `Applied valid configuration defaults to "${node.label}"`,
          before: cfg,
          after: node.config,
        });
      }
    }

    const activeCfg = (node.config ?? {}) as Record<string, unknown>;

    // Repair unbalanced {{ }} template expressions and missing "nodes." prefixes (e.g. {{n4.spreadsheetId}})
    for (const [cfgKey, cfgVal] of Object.entries(activeCfg)) {
      if (typeof cfgVal === 'string') {
        let updatedExpr = cfgVal;
        const openCount = (updatedExpr.match(/\{\{/g) ?? []).length;
        const closeCount = (updatedExpr.match(/\}\}/g) ?? []).length;
        if (openCount > closeCount) {
          const fixedExpr = `${updatedExpr.trim()}${'}}'.repeat(openCount - closeCount)}`;
          recordFix({
            issueCode: 'INVALID_EXPRESSION',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Field "${cfgKey}" had an unclosed template expression.`,
            description: `Closed template expression in "${node.label}" ${cfgKey}`,
            before: updatedExpr,
            after: fixedExpr,
          });
          updatedExpr = fixedExpr;
        }

        const fixedMissingNodesPrefix = updatedExpr.replace(
          /\{\{\s*([a-zA-Z0-9_-]+)\.([^{}]+?)\s*\}\}/g,
          (full, rootSeg: string, rest: string) => {
            if (
              rootSeg !== 'input' &&
              rootSeg !== 'trigger' &&
              rootSeg !== 'execution' &&
              rootSeg !== 'nodes' &&
              nodeMap.has(rootSeg)
            ) {
              return `{{nodes.${rootSeg}.${rest.trim()}}}`;
            }
            return full;
          },
        );
        if (fixedMissingNodesPrefix !== updatedExpr) {
          recordFix({
            issueCode: 'UNRESOLVABLE_EXPRESSION',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Expression in "${cfgKey}" referenced a node ID directly without the "nodes." prefix.`,
            description: `Fixed expression in "${node.label}" ${cfgKey} to include "nodes." prefix`,
            before: updatedExpr,
            after: fixedMissingNodesPrefix,
          });
          updatedExpr = fixedMissingNodesPrefix;
        }

        activeCfg[cfgKey] = updatedExpr;
      }
    }

    // Repair unsafe path syntax ({{input.foo}} or $.foo) in plain path fields
    for (const pathField of ['arrayPath', 'inputField', 'uniqueField', 'dedupeKeyField', 'field', 'nextCursorPath']) {
      const rawVal = activeCfg[pathField];
      if (typeof rawVal === 'string' && rawVal.trim() && isUnsafePathSyntax(rawVal)) {
        const cleaned = stripUnsafePathSyntax(rawVal);
        if (cleaned) {
          activeCfg[pathField] = cleaned;
          recordFix({
            issueCode: 'INCOMPATIBLE_PATH_SYNTAX',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Field "${pathField}" used template or JSONPath syntax ("${rawVal.trim()}") instead of a plain field path.`,
            description: `Normalized "${node.label}" ${pathField} to "${cleaned}"`,
            before: rawVal,
            after: cleaned,
          });
        }
      }
    }

    const upstreamNodes = (incomingByTarget.get(node.id) ?? [])
      .map((id) => nodeMap.get(id))
      .filter((n): n is WorkflowNode => Boolean(n));
    const upstreamSchema = getUpstreamSchema(node.id);

    // Repair json_parser missing or mismatched inputField
    if (node.type === 'json_parser') {
      const currentInputField = String(activeCfg.inputField ?? '').trim();
      for (const up of upstreamNodes) {
        if (up.type === 'ai_text_processor' && currentInputField !== 'text') {
          activeCfg.inputField = 'text';
          recordFix({
            issueCode: 'DATA_MAPPING_MISMATCH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `AI Text Processor outputs "text", but JSON Parser read "${currentInputField || '(empty)'}".`,
            description: `Pointed "${node.label}" inputField to "text"`,
            before: currentInputField,
            after: 'text',
          });
          break;
        }
        if (up.type === 'http_request' && !currentInputField) {
          activeCfg.inputField = 'body';
          recordFix({
            issueCode: 'DATA_MAPPING_MISMATCH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: 'HTTP Request outputs "body", but JSON Parser inputField was empty.',
            description: `Pointed "${node.label}" inputField to "body"`,
            before: currentInputField,
            after: 'body',
          });
          break;
        }
      }
    }

    // Repair data_transform arrayPath & mappingsJson against upstream output schema
    if (node.type === 'data_transform') {
      const currentArrayPath = String(activeCfg.arrayPath ?? '').trim();
      if (upstreamSchema?.arrayField) {
        if (!currentArrayPath && upstreamNodes.some((up) => up.type !== 'data_generator')) {
          activeCfg.arrayPath = upstreamSchema.arrayField;
          recordFix({
            issueCode: 'WRONG_ARRAY_PATH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Upstream outputs array under "${upstreamSchema.arrayField}", but arrayPath was not set.`,
            description: `Set "${node.label}" arrayPath to "${upstreamSchema.arrayField}"`,
            before: currentArrayPath || '(empty)',
            after: upstreamSchema.arrayField,
          });
        } else if (currentArrayPath && !upstreamSchema.rootFields.has(currentArrayPath)) {
          activeCfg.arrayPath = upstreamSchema.arrayField;
          recordFix({
            issueCode: 'WRONG_ARRAY_PATH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `arrayPath "${currentArrayPath}" does not exist in upstream output; expected "${upstreamSchema.arrayField}".`,
            description: `Corrected "${node.label}" arrayPath from "${currentArrayPath}" to "${upstreamSchema.arrayField}"`,
            before: currentArrayPath,
            after: upstreamSchema.arrayField,
          });
        }
      }

      let mappingsText = String(activeCfg.mappingsJson ?? '');
      const effectiveArrayPath = String(activeCfg.arrayPath ?? '').trim();
      if (effectiveArrayPath && mappingsText.trim()) {
        // When arrayPath is set, data_transform evaluates mappingsJson per-item, so strip $.records[*]. / $.issues[*]. prefixes
        const arrayPrefixRegex = new RegExp(
          `\\$\\.(?:records|items|${effectiveArrayPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?:\\[\\*\\])?\\.`,
          'g',
        );
        if (arrayPrefixRegex.test(mappingsText)) {
          const beforeText = mappingsText;
          mappingsText = mappingsText.replace(arrayPrefixRegex, '$.');
          activeCfg.mappingsJson = mappingsText;
          recordFix({
            issueCode: 'INCOMPATIBLE_FIELD_PATH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Data Transform used array prefix inside per-item mappingsJson while arrayPath="${effectiveArrayPath}" is set.`,
            description: `Simplified "${node.label}" per-item mapping paths to $.field`,
            before: beforeText,
            after: mappingsText,
          });
        }
      } else if (upstreamSchema?.arrayField && upstreamSchema.arrayField !== 'records' && mappingsText.includes('$.records')) {
        const beforeText = mappingsText;
        mappingsText = mappingsText.replace(/\$\.records/g, `$.${upstreamSchema.arrayField}`);
        activeCfg.mappingsJson = mappingsText;
        recordFix({
          issueCode: 'INCOMPATIBLE_FIELD_PATH',
          nodeId: node.id,
          nodeLabel: node.label,
          rootCause: `Data Transform referenced "$.records", but upstream outputs "${upstreamSchema.arrayField}".`,
          description: `Updated "${node.label}" mapping path from $.records to $.${upstreamSchema.arrayField}`,
          before: beforeText,
          after: mappingsText,
        });
      }

      if (upstreamSchema && mappingsText.trim()) {
        try {
          const parsedMappings = JSON.parse(mappingsText) as Record<string, unknown>;
          if (parsedMappings && typeof parsedMappings === 'object' && !Array.isArray(parsedMappings)) {
            let changed = false;
            const beforeMappings = { ...parsedMappings };
            for (const [col, expr] of Object.entries(parsedMappings)) {
              if (typeof expr !== 'string') continue;
              const match = /^(\$\.(?:[a-zA-Z0-9_]+(?:\[\*\])?\.)?)([a-zA-Z0-9_]+)$/.exec(expr.trim());
              if (match?.[2]) {
                const prefix = match[1]!;
                const fieldName = match[2];
                if (!upstreamSchema.itemFields.has(fieldName) && !upstreamSchema.rootFields.has(fieldName)) {
                  const resolved = resolveFieldAlias(fieldName, upstreamSchema.itemFields);
                  if (resolved) {
                    parsedMappings[col] = `${prefix}${resolved}`;
                    changed = true;
                  }
                }
              }
            }
            if (changed) {
              activeCfg.mappingsJson = JSON.stringify(parsedMappings);
              recordFix({
                issueCode: 'INCOMPATIBLE_FIELD_PATH',
                nodeId: node.id,
                nodeLabel: node.label,
                rootCause: 'Data Transform mapped one or more non-existent upstream field names.',
                description: `Updated "${node.label}" field mappings to match upstream output schema`,
                before: beforeMappings,
                after: parsedMappings,
              });
            }
          }
        } catch {
          // ignore
        }
      }
    }

    // Repair filter.field against upstream schema
    if (node.type === 'filter' && upstreamSchema) {
      const filterField = String(activeCfg.field ?? '').trim();
      if (filterField && !upstreamSchema.itemFields.has(filterField) && !upstreamSchema.rootFields.has(filterField)) {
        const resolved = resolveFieldAlias(filterField, upstreamSchema.itemFields);
        if (resolved) {
          activeCfg.field = resolved;
          recordFix({
            issueCode: 'MISSING_UPSTREAM_FIELD',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Filter field "${filterField}" does not exist in upstream output.`,
            description: `Updated "${node.label}" filter field from "${filterField}" to "${resolved}"`,
            before: filterField,
            after: resolved,
          });
        }
      }
    }

    // Repair google_sheets_append_rows / google_sheets_update_rows / get / find
    if (
      node.type === 'google_sheets_append_rows' ||
      node.type === 'google_sheets_update_rows' ||
      node.type === 'google_sheets_get_rows' ||
      node.type === 'google_sheets_find_rows'
    ) {
      const rawRange = String(activeCfg.range ?? '').trim();
      if (rawRange) {
        const quoted = quoteSheetRangeIfNeeded(rawRange);
        if (quoted !== rawRange) {
          activeCfg.range = quoted;
          recordFix({
            issueCode: 'UNQUOTED_SHEET_RANGE',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Sheet range "${rawRange}" contained spaces without single quotes.`,
            description: `Quoted sheet range as "${quoted}"`,
            before: rawRange,
            after: quoted,
          });
        } else if (!SHEET_RANGE_REGEX.test(rawRange)) {
          const bangIdx = rawRange.indexOf('!');
          const sheetName = bangIdx > 0 ? rawRange.slice(0, bangIdx).replace(/[^a-zA-Z0-9_ ']/g, '').trim() : '';
          const normalized = sheetName ? quoteSheetRangeIfNeeded(`${sheetName}!A:Z`) : 'Sheet1!A:Z';
          activeCfg.range = normalized;
          recordFix({
            issueCode: 'INVALID_SPREADSHEET_RANGE',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Spreadsheet range "${rawRange}" was not valid A1 notation.`,
            description: `Normalized "${node.label}" range to "${normalized}"`,
            before: rawRange,
            after: normalized,
          });
        }
      }
    }

    if (node.type === 'google_sheets_append_rows' || node.type === 'google_sheets_update_rows') {
      const rawValues = String(activeCfg.valuesJson ?? '').trim();
      const nonTriggerUpstreams = upstreamNodes.filter((up) => up.category !== 'trigger');

      // Disambiguate multiple upstream inputs on append node
      if (node.type === 'google_sheets_append_rows' && nonTriggerUpstreams.length > 1 && (!rawValues || rawValues === '{{input}}')) {
        const preferredDataNode =
          nonTriggerUpstreams.find((up) => up.type === 'data_transform') ??
          nonTriggerUpstreams.find((up) => up.type === 'json_parser') ??
          nonTriggerUpstreams.find((up) => up.type === 'data_generator') ??
          nonTriggerUpstreams.find((up) => up.type !== 'google_sheets_create_spreadsheet');
        if (preferredDataNode) {
          const arrField =
            preferredDataNode.type !== 'data_transform' && preferredDataNode.type !== 'json_parser'
              ? KNOWN_ARRAY_OUTPUT_FIELD[preferredDataNode.type]
              : undefined;
          const expr = arrField
            ? `{{nodes.${preferredDataNode.id}.${arrField}}}`
            : `{{nodes.${preferredDataNode.id}}}`;
          activeCfg.valuesJson = expr;
          recordFix({
            issueCode: 'AMBIGUOUS_UPSTREAM_INPUT',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `"${node.label}" had multiple upstream connections while reading ambiguous "{{input}}".`,
            description: `Wired "${node.label}" valuesJson explicitly to ${expr}`,
            before: rawValues || '(empty)',
            after: expr,
          });
        }
      } else if (!rawValues) {
        activeCfg.valuesJson = '{{input}}';
        recordFix({
          issueCode: 'INVALID_SHEETS_VALUES',
          nodeId: node.id,
          nodeLabel: node.label,
          rootCause: 'Google Sheets values expression was empty.',
          description: `Set "${node.label}" valuesJson to "{{input}}"`,
          before: rawValues,
          after: '{{input}}',
        });
      } else if (rawValues === '{{input.values}}') {
        const fromTransformOrArray = upstreamNodes.some(
          (up) =>
            up.type === 'data_transform' ||
            up.type === 'json_parser' ||
            up.type === 'data_generator',
        );
        if (fromTransformOrArray) {
          activeCfg.valuesJson = '{{input}}';
          recordFix({
            issueCode: 'DATA_MAPPING_MISMATCH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: 'Upstream node outputs an array directly rather than an object with a "values" property.',
            description: `Updated "${node.label}" valuesJson from "{{input.values}}" to "{{input}}"`,
            before: rawValues,
            after: '{{input}}',
          });
        }
      } else if (!rawValues.includes('{{')) {
        try {
          const parsed = JSON.parse(rawValues);
          if (!Array.isArray(parsed)) {
            activeCfg.valuesJson = '{{input}}';
            recordFix({
              issueCode: 'INVALID_SHEETS_VALUES',
              nodeId: node.id,
              nodeLabel: node.label,
              rootCause: 'Google Sheets valuesJson was not a JSON array or template expression.',
              description: `Reset "${node.label}" valuesJson to "{{input}}"`,
              before: rawValues,
              after: '{{input}}',
            });
          }
        } catch {
          activeCfg.valuesJson = '{{input}}';
          recordFix({
            issueCode: 'INVALID_SHEETS_VALUES',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Google Sheets valuesJson ("${rawValues.slice(0, 40)}") was invalid JSON.`,
            description: `Repaired "${node.label}" valuesJson to "{{input}}"`,
            before: rawValues,
            after: '{{input}}',
          });
        }
      }

      // Canonicalize columnOrder & dedupeKeyField consistency when upstream is github_list_issues
      if (node.type === 'google_sheets_append_rows') {
        const hasGithubIssuesUpstream = (() => {
          const visited = new Set<string>();
          const q = [...(incomingByTarget.get(node.id) ?? [])];
          while (q.length > 0) {
            const id = q.shift()!;
            if (visited.has(id)) continue;
            visited.add(id);
            const up = nodeMap.get(id);
            if (!up) continue;
            if (up.type === 'github_list_issues') return true;
            for (const prev of incomingByTarget.get(up.id) ?? []) q.push(prev);
          }
          return false;
        })();

        if (hasGithubIssuesUpstream && typeof activeCfg.columnOrder === 'string' && activeCfg.columnOrder.trim()) {
          const cols = activeCfg.columnOrder.split(',').map((s) => s.trim()).filter(Boolean);
          const canonicalCols = cols.map((c) => {
            const cl = c.toLowerCase();
            if (cl === 'link' || cl === 'url' || cl === 'issue_link' || cl === 'issue link' || cl === 'htmlurl') return 'html_url';
            if (cl === 'created' || cl === 'createdat' || cl === 'created_date' || cl === 'created date' || cl === 'date') return 'created_at';
            return c;
          });
          const nextColOrder = canonicalCols.join(', ');
          if (nextColOrder !== activeCfg.columnOrder) {
            recordFix({
              issueCode: 'COLUMN_NAME_INCONSISTENCY',
              nodeId: node.id,
              nodeLabel: node.label,
              rootCause: `columnOrder used alias column names instead of canonical GitHub issue fields.`,
              description: `Standardized "${node.label}" columnOrder to "${nextColOrder}"`,
              before: activeCfg.columnOrder,
              after: nextColOrder,
            });
            activeCfg.columnOrder = nextColOrder;
          }
        }
      }

      // Fix dedupeKeyField if it doesn't exist in upstream schema
      if (node.type === 'google_sheets_append_rows' && upstreamSchema) {
        const dedupeKey = String(activeCfg.dedupeKeyField ?? '').trim();
        if (dedupeKey && !upstreamSchema.itemFields.has(dedupeKey)) {
          const resolved = resolveFieldAlias(dedupeKey, upstreamSchema.itemFields) ?? pickBestUniqueField(upstreamSchema.itemFields);
          if (resolved && resolved !== dedupeKey) {
            activeCfg.dedupeKeyField = resolved;
            recordFix({
              issueCode: 'MISSING_UPSTREAM_FIELD',
              nodeId: node.id,
              nodeLabel: node.label,
              rootCause: `Dedupe key "${dedupeKey}" does not exist in upstream output fields.`,
              description: `Set "${node.label}" dedupeKeyField to real upstream field "${resolved}"`,
              before: dedupeKey,
              after: resolved,
            });
          }
        }
      }
    }

    // Repair assert_data requiredFields, uniqueField, and bounds (NEVER lower minCount to 0 to hide failures)
    if (node.type === 'assert_data') {
      if (upstreamSchema) {
        const rawReq = String(activeCfg.requiredFields ?? '').trim();
        if (rawReq) {
          const reqList = rawReq.split(',').map((s) => s.trim()).filter(Boolean);
          const repairedList: string[] = [];
          let reqChanged = false;
          for (const rf of reqList) {
            if (upstreamSchema.itemFields.has(rf)) {
              repairedList.push(rf);
            } else {
              const resolved = resolveFieldAlias(rf, upstreamSchema.itemFields);
              if (resolved) {
                repairedList.push(resolved);
              }
              reqChanged = true;
            }
          }
          const nextReq = Array.from(new Set(repairedList)).join(', ');
          if (reqChanged && nextReq !== rawReq) {
            activeCfg.requiredFields = nextReq;
            recordFix({
              issueCode: 'MISSING_UPSTREAM_FIELD',
              nodeId: node.id,
              nodeLabel: node.label,
              rootCause: 'Assertion requiredFields referenced field(s) not present in upstream output.',
              description: `Updated "${node.label}" requiredFields to "${nextReq || '(none)'}"`,
              before: rawReq,
              after: nextReq,
            });
          }
        }

        const uniqueField = String(activeCfg.uniqueField ?? '').trim();
        if (uniqueField && !upstreamSchema.itemFields.has(uniqueField)) {
          const resolved = resolveFieldAlias(uniqueField, upstreamSchema.itemFields) ?? pickBestUniqueField(upstreamSchema.itemFields) ?? '';
          if (resolved !== uniqueField) {
            activeCfg.uniqueField = resolved;
            recordFix({
              issueCode: 'MISSING_UPSTREAM_FIELD',
              nodeId: node.id,
              nodeLabel: node.label,
              rootCause: `Assertion uniqueField "${uniqueField}" does not exist in upstream output.`,
              description: resolved
                ? `Updated "${node.label}" uniqueField from "${uniqueField}" to "${resolved}"`
                : `Cleared invalid uniqueField "${uniqueField}" on "${node.label}"`,
              before: uniqueField,
              after: resolved,
            });
          }
        }
      }

      let expectedCount = Number(activeCfg.expectedCount ?? -1);
      let minCount = Number(activeCfg.minCount ?? -1);

      const visited = new Set<string>();
      const queue = [...(incomingByTarget.get(node.id) ?? [])];
      let upstreamGenCount: number | null = null;
      while (queue.length > 0) {
        const upId = queue.shift()!;
        if (visited.has(upId)) continue;
        visited.add(upId);
        const upNode = nodeMap.get(upId);
        if (!upNode) continue;
        if (upNode.type === 'data_generator') {
          upstreamGenCount = Number((upNode.config as { recordCount?: number })?.recordCount ?? 10);
          break;
        }
        if (upNode.type === 'assert_data' || upNode.type === 'delay') {
          for (const prevId of incomingByTarget.get(upNode.id) ?? []) {
            queue.push(prevId);
          }
        }
      }

      if (upstreamGenCount !== null) {
        if (expectedCount >= 0 && expectedCount !== upstreamGenCount) {
          const prevExpected = expectedCount;
          activeCfg.expectedCount = upstreamGenCount;
          expectedCount = upstreamGenCount;
          recordFix({
            issueCode: 'RECORD_COUNT_ASSERTION_MISMATCH',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Assertion expected ${prevExpected} records, but upstream generator produces ${upstreamGenCount}.`,
            description: `Aligned "${node.label}" expectedCount to ${upstreamGenCount}`,
            before: prevExpected,
            after: upstreamGenCount,
          });
        }
        if (minCount >= 0 && minCount > upstreamGenCount && upstreamGenCount > 0) {
          const prevMin = minCount;
          activeCfg.minCount = upstreamGenCount;
          minCount = upstreamGenCount;
          recordFix({
            issueCode: 'RECORD_COUNT_MIN_VIOLATION',
            nodeId: node.id,
            nodeLabel: node.label,
            rootCause: `Assertion required at least ${prevMin} records, but upstream generator produces ${upstreamGenCount}.`,
            description: `Aligned "${node.label}" minCount to ${upstreamGenCount}`,
            before: prevMin,
            after: upstreamGenCount,
          });
        }
      }

      if (expectedCount >= 0 && minCount >= 0 && expectedCount < minCount && expectedCount > 0) {
        const prevMin = minCount;
        activeCfg.minCount = expectedCount;
        recordFix({
          issueCode: 'INCOMPATIBLE_ASSERT_BOUNDS',
          nodeId: node.id,
          nodeLabel: node.label,
          rootCause: `Assertion expectedCount (${expectedCount}) was less than minCount (${prevMin}).`,
          description: `Adjusted "${node.label}" minCount to ${expectedCount}`,
          before: prevMin,
          after: expectedCount,
        });
      }
    }

    node.config = activeCfg;
  }

  // 4. Ensure non-empty workflow has a trigger connected to the entry node
  const hasTrigger = graph.nodes.some((n) => n.category === 'trigger');
  if (graph.nodes.length > 0 && !hasTrigger) {
    const inDeg = new Map<string, number>();
    for (const n of graph.nodes) inDeg.set(n.id, 0);
    for (const e of graph.edges) inDeg.set(e.target, (inDeg.get(e.target) ?? 0) + 1);

    const entryNode =
      graph.nodes.find((n) => (inDeg.get(n.id) ?? 0) === 0) ?? graph.nodes[0]!;
    const triggerId = graph.nodes.some((n) => n.id === 'trigger_1')
      ? `trigger_${Date.now()}`
      : 'trigger_1';
    const triggerNode: WorkflowNode = {
      id: triggerId,
      type: 'manual_trigger',
      category: 'trigger',
      label: 'Manual Trigger',
      position: {
        x: Math.max(0, (entryNode.position?.x ?? 200) - 240),
        y: entryNode.position?.y ?? 200,
      },
      config: { sampleInputJson: '{}' },
    };
    graph.nodes.unshift(triggerNode);
    graph.edges.unshift({
      id: `edge_${triggerId}_${entryNode.id}`,
      source: triggerId,
      target: entryNode.id,
      sourceHandle: 'out',
      targetHandle: 'in',
    });
    recordFix({
      issueCode: 'NO_TRIGGER',
      nodeId: triggerId,
      nodeLabel: triggerNode.label,
      rootCause: 'Workflow had no trigger node to start execution.',
      description: `Added Manual Trigger connected to "${entryNode.label}"`,
      before: 'no trigger',
      after: triggerNode.label,
    });
  }

  // 5. Re-validate repaired graph
  const validation = validateWorkflowGraph(graph.nodes, graph.edges);

  return {
    healed: fixes.length > 0,
    fixCount: fixes.length,
    summary: formatSelfHealSummary(fixes.length),
    fixes,
    graph,
    validation,
  };
}

const AUTH_ERROR_PATTERN =
  /(\b401\b|\b403\b|unauthorized|invalid_grant|token.*expired|expired or revoked|insufficient_scopes|insufficient permissions|credential is missing|reconnect|requires a connected|has not been used in project|api has not been used|api is disabled)/i;

export function isAuthOrCredentialError(message: string | null | undefined): boolean {
  if (!message) return false;
  return AUTH_ERROR_PATTERN.test(message);
}

export function formatActionableUserGuidance(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes('has not been used in project') || lower.includes('api is disabled')) {
    return `Google API is not enabled in your Cloud project. Enable the required API in Google Cloud Console (https://console.cloud.google.com/apis/library) and retry. (${message})`;
  }
  return `Authentication error — please reconnect your account at /credentials and try again. (${message})`;
}

export function countUpstreamItems(output: unknown): number {
  if (!output) return 0;
  if (Array.isArray(output)) return output.length;
  if (typeof output === 'object') {
    const rec = output as Record<string, unknown>;
    for (const key of ['issues', 'commits', 'repositories', 'pullRequests', 'records', 'rows', 'messages', 'matches', 'values']) {
      if (Array.isArray(rec[key])) return (rec[key] as unknown[]).length;
    }
    if (typeof rec.count === 'number') return rec.count;
  }
  return 0;
}

export function detectZeroRowSilentFailure(
  graph: HealableWorkflowGraph,
  nodeResults: Record<string, unknown>,
): { failed: boolean; appendNodeId?: string; appendNodeLabel?: string; upstreamCount: number } {
  let maxUpstreamCount = 0;
  for (const node of graph.nodes) {
    if (node.type === 'google_sheets_append_rows') continue;
    const count = countUpstreamItems(nodeResults[node.id]);
    if (count > maxUpstreamCount) maxUpstreamCount = count;
  }
  if (maxUpstreamCount === 0) {
    return { failed: false, upstreamCount: 0 };
  }

  for (const node of graph.nodes) {
    if (node.type !== 'google_sheets_append_rows') continue;
    const out = nodeResults[node.id] as
      | { updatedRows?: number; metrics?: { inserted?: number; skipped?: number } }
      | undefined;
    if (!out) continue;
    const inserted = Number(out.metrics?.inserted ?? out.updatedRows ?? 0);
    const skipped = Number(out.metrics?.skipped ?? 0);
    if (inserted === 0 && skipped === 0) {
      return {
        failed: true,
        appendNodeId: node.id,
        appendNodeLabel: node.label,
        upstreamCount: maxUpstreamCount,
      };
    }
  }
  return { failed: false, upstreamCount: maxUpstreamCount };
}

export function diagnoseAndRepairRuntimeExecution(params: {
  graph: HealableWorkflowGraph;
  status: string;
  errorMessage?: string | null;
  nodeResults: Record<string, unknown>;
}): {
  isAuthFailure: boolean;
  authErrorMessage?: string;
  zeroRowFailure: boolean;
  shouldRetry: boolean;
  healed: SelfHealingResult;
} {
  if (params.status === 'FAILED' && isAuthOrCredentialError(params.errorMessage)) {
    return {
      isAuthFailure: true,
      authErrorMessage: formatActionableUserGuidance(params.errorMessage ?? 'Authentication required.'),
      zeroRowFailure: false,
      shouldRetry: false,
      healed: selfHealWorkflow(params.graph),
    };
  }

  const zeroRow =
    params.status === 'SUCCESS'
      ? detectZeroRowSilentFailure(params.graph, params.nodeResults)
      : { failed: false, upstreamCount: 0 };

  const healed = selfHealWorkflow(params.graph);
  const extraFixes = [...healed.fixes];

  if (zeroRow.failed && zeroRow.appendNodeId) {
    const appendNode = healed.graph.nodes.find((n) => n.id === zeroRow.appendNodeId);
    if (appendNode) {
      const cfg = (appendNode.config ?? {}) as Record<string, unknown>;
      if (String(cfg.valuesJson ?? '').trim() !== '{{input}}') {
        const prev = cfg.valuesJson;
        cfg.valuesJson = '{{input}}';
        appendNode.config = cfg;
        extraFixes.push({
          issueCode: 'ZERO_ROW_WRITE',
          nodeId: appendNode.id,
          nodeLabel: appendNode.label,
          rootCause: `Append node wrote 0 rows despite ${zeroRow.upstreamCount} upstream record(s).`,
          description: `Reset "${appendNode.label}" valuesJson to "{{input}}"`,
          before: prev,
          after: '{{input}}',
        });
      }
    }
  }

  const finalHealed: SelfHealingResult = {
    ...healed,
    healed: extraFixes.length > 0,
    fixCount: extraFixes.length,
    summary: formatSelfHealSummary(extraFixes.length),
    fixes: extraFixes,
  };

  return {
    isAuthFailure: false,
    zeroRowFailure: zeroRow.failed,
    shouldRetry: finalHealed.healed && (params.status === 'FAILED' || zeroRow.failed),
    healed: finalHealed,
  };
}

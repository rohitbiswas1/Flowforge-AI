import type { WorkflowEdge, WorkflowNode } from './schemas.js';
import { getNodeDefinition } from './nodes.js';
import { getKnownUpstreamSample, isUnsafePathSyntax } from './mapping.js';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface GraphValidationResult {
  valid: boolean;
  executionReady: boolean;
  issues: ValidationIssue[];
  stats: {
    nodeCount: number;
    edgeCount: number;
    triggerCount: number;
    maxDepth: number;
  };
}

export function validateWorkflowGraph(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
): GraphValidationResult {
  const issues: ValidationIssue[] = [];
  const nodeMap = new Map<string, WorkflowNode>();
  const edgeIds = new Set<string>();
  const edgeSignatures = new Set<string>();

  // 1. Unique node IDs, valid node types, and config validation
  for (const node of nodes) {
    if (nodeMap.has(node.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_NODE_ID',
        message: `Duplicate node ID "${node.id}".`,
        nodeId: node.id,
      });
      continue;
    }
    nodeMap.set(node.id, node);

    const def = getNodeDefinition(node.type);
    if (!def) {
      issues.push({
        severity: 'error',
        code: 'INVALID_NODE_TYPE',
        message: `Node "${node.label}" has unknown type "${node.type}".`,
        nodeId: node.id,
      });
      continue;
    }

    const parsedConfig = def.configSchema.safeParse(node.config ?? {});
    if (!parsedConfig.success) {
      for (const err of parsedConfig.error.errors) {
        issues.push({
          severity: 'error',
          code: 'INVALID_NODE_CONFIG',
          message: `${node.label}: ${err.path.join('.') || 'config'} — ${err.message}`,
          nodeId: node.id,
        });
      }
    }
  }

  // 2. Edge checks: unique IDs, existing nodes, valid handles, port compatibility, self-loops, duplicates
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  const connectedNodes = new Set<string>();
  const outgoingHandles = new Map<string, Set<string>>();

  for (const node of nodeMap.values()) {
    adj.set(node.id, []);
    inDegree.set(node.id, 0);
    outgoingHandles.set(node.id, new Set());
  }

  for (const edge of edges) {
    if (edgeIds.has(edge.id)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_EDGE_ID',
        message: `Duplicate edge ID "${edge.id}".`,
        edgeId: edge.id,
      });
    }
    edgeIds.add(edge.id);

    if (edge.source === edge.target) {
      issues.push({
        severity: 'error',
        code: 'SELF_LOOP',
        message: 'A node cannot connect to itself.',
        edgeId: edge.id,
        nodeId: edge.source,
      });
      continue;
    }

    const sourceNode = nodeMap.get(edge.source);
    const targetNode = nodeMap.get(edge.target);

    if (!sourceNode || !targetNode) {
      issues.push({
        severity: 'error',
        code: 'MISSING_EDGE_ENDPOINT',
        message: `Edge "${edge.id}" references a missing source or target node.`,
        edgeId: edge.id,
      });
      continue;
    }

    const sig = `${edge.source}:${edge.sourceHandle ?? 'out'}->${edge.target}:${edge.targetHandle ?? 'in'}`;
    if (edgeSignatures.has(sig)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_EDGE',
        message: `Duplicate connection between "${sourceNode.label}" and "${targetNode.label}".`,
        edgeId: edge.id,
      });
      continue;
    }
    edgeSignatures.add(sig);

    const sourceDef = getNodeDefinition(sourceNode.type);
    const targetDef = getNodeDefinition(targetNode.type);

    if (sourceDef && targetDef) {
      const sourceHandle = edge.sourceHandle ?? sourceDef.outputs[0]?.id;
      const targetHandle = edge.targetHandle ?? targetDef.inputs[0]?.id;

      const sourcePort = sourceDef.outputs.find((p) => p.id === sourceHandle);
      const targetPort = targetDef.inputs.find((p) => p.id === targetHandle);

      if (!sourcePort) {
        issues.push({
          severity: 'error',
          code: 'INVALID_SOURCE_HANDLE',
          message: `"${sourceNode.label}" does not have output port "${edge.sourceHandle ?? 'default'}".`,
          edgeId: edge.id,
          nodeId: sourceNode.id,
        });
      }
      if (!targetPort) {
        issues.push({
          severity: 'error',
          code: 'INVALID_TARGET_HANDLE',
          message: `"${targetNode.label}" does not accept input on port "${edge.targetHandle ?? 'default'}".`,
          edgeId: edge.id,
          nodeId: targetNode.id,
        });
      }

      if (
        sourcePort &&
        targetPort &&
        sourcePort.dataType !== 'any' &&
        targetPort.dataType !== 'any' &&
        sourcePort.dataType !== targetPort.dataType
      ) {
        issues.push({
          severity: 'error',
          code: 'INCOMPATIBLE_PORTS',
          message: `Incompatible port types: ${sourcePort.dataType} -> ${targetPort.dataType}.`,
          edgeId: edge.id,
        });
      }

      if (sourceHandle) {
        outgoingHandles.get(sourceNode.id)?.add(sourceHandle);
      }
    }

    connectedNodes.add(edge.source);
    connectedNodes.add(edge.target);
    adj.get(edge.source)?.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  // 3. Cycle detection & longest path depth via Kahn's algorithm O(V + E)
  const queue: string[] = [];
  const depth = new Map<string, number>();

  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(id);
      depth.set(id, 1);
    }
  }

  let visitedCount = 0;
  let maxDepth = 0;

  while (queue.length > 0) {
    const current = queue.shift()!;
    visitedCount++;
    const currentDepth = depth.get(current) ?? 1;
    if (currentDepth > maxDepth) maxDepth = currentDepth;

    for (const next of adj.get(current) ?? []) {
      const nextDepth = Math.max(depth.get(next) ?? 1, currentDepth + 1);
      depth.set(next, nextDepth);
      const deg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, deg);
      if (deg === 0) {
        queue.push(next);
      }
    }
  }

  if (visitedCount < nodeMap.size) {
    issues.push({
      severity: 'error',
      code: 'CYCLE_DETECTED',
      message: 'Workflow contains a cycle. FlowForge workflows must be directed acyclic graphs (DAGs).',
    });
  }

  // 4. Trigger & reachability checks
  const triggers = nodes.filter((n) => n.category === 'trigger');
  if (nodes.length > 0 && triggers.length === 0) {
    issues.push({
      severity: 'warning',
      code: 'MISSING_TRIGGER',
      message: 'Add at least one Trigger node so the workflow can be started.',
    });
  }

  if (triggers.length > 0 && nodes.length > 1) {
    const reachable = new Set<string>();
    const bfs: string[] = triggers.map((t) => t.id);
    for (const id of bfs) reachable.add(id);

    while (bfs.length > 0) {
      const curr = bfs.shift()!;
      for (const next of adj.get(curr) ?? []) {
        if (!reachable.has(next)) {
          reachable.add(next);
          bfs.push(next);
        }
      }
    }

    for (const node of nodes) {
      if (!reachable.has(node.id)) {
        issues.push({
          severity: 'warning',
          code: 'UNREACHABLE_NODE',
          message: `Node "${node.label}" is not reachable from any Trigger.`,
          nodeId: node.id,
        });
      }
    }
  }

  // 5. Disconnected node & conditional branch checks
  if (nodes.length > 1) {
    for (const node of nodes) {
      if (!connectedNodes.has(node.id)) {
        issues.push({
          severity: 'warning',
          code: 'DISCONNECTED_NODE',
          message: `Node "${node.label}" is disconnected from the graph.`,
          nodeId: node.id,
        });
      }
    }
  }

  for (const node of nodes) {
    if (node.type === 'if_else') {
      const handles = outgoingHandles.get(node.id);
      if (!handles || (!handles.has('true') && !handles.has('false'))) {
        issues.push({
          severity: 'warning',
          code: 'UNCONNECTED_BRANCH',
          message: `Conditional node "${node.label}" has neither True nor False branch connected.`,
          nodeId: node.id,
        });
      }
    }
  }

  // 6. Static data-mapping compatibility checks
  const incomingByTarget = new Map<string, string[]>();
  for (const edge of edges) {
    const list = incomingByTarget.get(edge.target) ?? [];
    list.push(edge.source);
    incomingByTarget.set(edge.target, list);
  }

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

  function getKnownUpstreamSchema(startNodeId: string): {
    arrayField?: string;
    itemFields: Set<string>;
    rootFields: Set<string>;
  } | null {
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
              return { itemFields: new Set(keys), rootFields: new Set(keys) };
            }
          }
        } catch {
          // ignore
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
          // ignore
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
        if (rootFields.size > 0) {
          return { itemFields: rootFields, rootFields };
        }
      }

      if (up.type === 'assert_data' || up.type === 'delay' || up.type === 'filter') {
        for (const prevId of incomingByTarget.get(up.id) ?? []) {
          queue.push(prevId);
        }
      }
    }
    return null;
  }

  for (const node of nodes) {
    const upstreamIds = incomingByTarget.get(node.id) ?? [];
    const upstreamNodes = upstreamIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is WorkflowNode => Boolean(n));
    const upstreamSchema = getKnownUpstreamSchema(node.id);

    // Check for unbalanced {{ }} template expressions, unresolvable node references, and placeholder values
    const cfgObj = (node.config ?? {}) as Record<string, unknown>;
    const def = getNodeDefinition(node.type);

    if (def?.requiresCredential && def.credentialProvider && !node.credentialId) {
      issues.push({
        severity: 'warning',
        code: 'MISSING_CREDENTIAL',
        message: `Node "${node.label}" requires a connected ${def.credentialProvider.replace('_', ' ')} credential.`,
        nodeId: node.id,
      });
    }

    if (node.type === 'gmail_create_draft' || node.type === 'gmail_send_message') {
      if (!String(cfgObj.to ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" is missing a recipient email address ("to").`,
          nodeId: node.id,
        });
      }
      if (!String(cfgObj.subject ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" is missing an email subject ("subject").`,
          nodeId: node.id,
        });
      }
    }

    if (node.type === 'http_request') {
      if (!String(cfgObj.url ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" needs a target HTTP URL ("url").`,
          nodeId: node.id,
        });
      }
    }

    if (
      node.type === 'github_list_issues' ||
      node.type === 'github_list_commits' ||
      node.type === 'github_list_pull_requests' ||
      node.type === 'github_get_repository' ||
      node.type === 'github_get_pull_request' ||
      node.type === 'github_create_issue'
    ) {
      if (!String(cfgObj.owner ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" needs a GitHub repository owner ("owner").`,
          nodeId: node.id,
        });
      }
      if (!String(cfgObj.repo ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" needs a GitHub repository name ("repo").`,
          nodeId: node.id,
        });
      }
    }

    if (
      node.type === 'telegram_send_message' ||
      node.type === 'telegram_send_photo' ||
      node.type === 'telegram_get_chat'
    ) {
      if (!String(cfgObj.chatId ?? '').trim()) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_REQUIRED_CONFIG',
          message: `Node "${node.label}" needs a Telegram Chat ID ("chatId").`,
          nodeId: node.id,
        });
      }
    }

    for (const [cfgKey, cfgVal] of Object.entries(cfgObj)) {
      if (typeof cfgVal === 'string') {
        const trimmedVal = cfgVal.trim();
        const openCount = (cfgVal.match(/\{\{/g) ?? []).length;
        const closeCount = (cfgVal.match(/\}\}/g) ?? []).length;
        if (openCount !== closeCount) {
          issues.push({
            severity: 'error',
            code: 'INVALID_EXPRESSION',
            message: `Node "${node.label}" field "${cfgKey}" has an unclosed or invalid template expression.`,
            nodeId: node.id,
          });
        }

        // Detect explicit placeholder tokens such as YOUR_SPREADSHEET_ID or <placeholder>
        if (/^(?:YOUR_|<[^>]+>|placeholder|spreadsheet[_-]?id)$/i.test(trimmedVal)) {
          issues.push({
            severity: 'warning',
            code: 'PLACEHOLDER_VALUE',
            message: `Node "${node.label}" field "${cfgKey}" still uses a placeholder value ("${trimmedVal.slice(0, 60)}"). Replace it with a real value.`,
            nodeId: node.id,
          });
        }

        // Detect unresolvable {{...}} expressions like {{n4.spreadsheetId}} (missing nodes. prefix) or unknown node IDs
        const exprMatches = trimmedVal.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g);
        for (const m of exprMatches) {
          const expr = m[1]?.trim() ?? '';
          if (!expr) continue;
          const segments = expr.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
          const rootSeg = segments[0];
          if (!rootSeg) continue;

          if (rootSeg !== 'input' && rootSeg !== 'trigger' && rootSeg !== 'execution' && rootSeg !== 'nodes') {
            issues.push({
              severity: 'error',
              code: 'UNRESOLVABLE_EXPRESSION',
              message: nodeMap.has(rootSeg)
                ? `Node "${node.label}" expression "{{${expr}}}" is missing the "nodes." prefix. Use "{{nodes.${expr}}}".`
                : `Node "${node.label}" expression "{{${expr}}}" references unknown root "${rootSeg}".`,
              nodeId: node.id,
            });
          } else if (rootSeg === 'nodes') {
            const targetId = segments[1];
            if (!targetId || !nodeMap.has(targetId)) {
              issues.push({
                severity: 'error',
                code: 'UNRESOLVABLE_EXPRESSION',
                message: `Node "${node.label}" expression "{{${expr}}}" references missing node "${targetId ?? ''}".`,
                nodeId: node.id,
              });
            } else {
              const targetNode = nodeMap.get(targetId)!;
              const sample = getKnownUpstreamSample(targetNode.type);
              const fieldSeg = segments[2] === 'output' ? segments[3] : segments[2];
              if (
                fieldSeg &&
                sample &&
                typeof sample === 'object' &&
                !Array.isArray(sample) &&
                Object.keys(sample as object).length > 0 &&
                !(fieldSeg in (sample as Record<string, unknown>))
              ) {
                issues.push({
                  severity: 'warning',
                  code: 'UNRESOLVABLE_EXPRESSION',
                  message: `Node "${node.label}" expression "{{${expr}}}" references field "${fieldSeg}" which "${targetNode.label}" does not output.`,
                  nodeId: node.id,
                });
              }
            }
          }
        }
      }
    }

    // Validate plain path fields do not contain {{...}} template or $ JSONPath syntax
    for (const pathField of ['arrayPath', 'inputField', 'uniqueField', 'dedupeKeyField', 'field', 'nextCursorPath']) {
      const rawVal = cfgObj[pathField];
      if (typeof rawVal === 'string' && rawVal.trim()) {
        const syntaxErr = isUnsafePathSyntax(rawVal);
        if (syntaxErr) {
          const suggested = rawVal
            .trim()
            .replace(/^\{\{\s*(?:input\.)?([^}]+?)\s*\}\}$/, '$1')
            .replace(/^\$\./, '');
          issues.push({
            severity: 'error',
            code: 'INCOMPATIBLE_PATH_SYNTAX',
            message: `Node "${node.label}" field "${pathField}" uses incompatible syntax "${rawVal.trim()}". Use a plain path like "${suggested}" without {{...}} or $.`,
            nodeId: node.id,
          });
        }
      }
    }

    if (node.type === 'data_transform') {
      const cfg = (node.config ?? {}) as { mappingsJson?: string; arrayPath?: string };
      const mappingsText = String(cfg.mappingsJson ?? '');
      const arrayPath = String(cfg.arrayPath ?? '').trim();

      if (upstreamSchema?.arrayField && arrayPath && !upstreamSchema.rootFields.has(arrayPath)) {
        issues.push({
          severity: 'warning',
          code: 'WRONG_ARRAY_PATH',
          message: `Node "${node.label}" sets arrayPath to "${arrayPath}", but upstream outputs "${upstreamSchema.arrayField}".`,
          nodeId: node.id,
        });
      }

      for (const up of upstreamNodes) {
        const expectedField = KNOWN_ARRAY_OUTPUT_FIELD[up.type];
        if (expectedField && expectedField !== 'records' && mappingsText.includes('$.records')) {
          issues.push({
            severity: 'warning',
            code: 'INCOMPATIBLE_FIELD_PATH',
            message: `Node "${node.label}" references "$.records", but upstream "${up.label}" outputs "${expectedField}".`,
            nodeId: node.id,
          });
        }
      }

      const hasDynamicUpstream = upstreamNodes.some(
        (up) =>
          up.type === 'http_request' ||
          up.type === 'json_parser' ||
          up.type === 'webhook_trigger',
      );
      if (!hasDynamicUpstream && upstreamSchema && mappingsText.trim()) {
        try {
          const parsedMappings = JSON.parse(mappingsText) as Record<string, unknown>;
          if (parsedMappings && typeof parsedMappings === 'object' && !Array.isArray(parsedMappings)) {
            for (const [targetCol, expr] of Object.entries(parsedMappings)) {
              if (typeof expr !== 'string') continue;
              const fieldMatch = /^\$\.(?:[a-zA-Z0-9_]+(?:\[\*\])?\.)?([a-zA-Z0-9_]+)$/.exec(expr.trim());
              if (fieldMatch?.[1] && !upstreamSchema.itemFields.has(fieldMatch[1]) && !upstreamSchema.rootFields.has(fieldMatch[1])) {
                issues.push({
                  severity: 'warning',
                  code: 'INCOMPATIBLE_FIELD_PATH',
                  message: `Node "${node.label}" maps "${targetCol}" from missing upstream field "${fieldMatch[1]}".`,
                  nodeId: node.id,
                });
              }
            }
          }
        } catch {
          // ignore JSON parse errors (handled by schema/doctor)
        }
      }
    }

    if (node.type === 'filter') {
      const filterField = String(cfgObj.field ?? '').trim();
      if (filterField && upstreamSchema && !upstreamSchema.itemFields.has(filterField) && !upstreamSchema.rootFields.has(filterField)) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_UPSTREAM_FIELD',
          message: `Node "${node.label}" filters by "${filterField}", which is not in upstream output fields.`,
          nodeId: node.id,
        });
      }
    }

    if (node.type === 'assert_data') {
      const cfg = (node.config ?? {}) as {
        expectedCount?: number;
        minCount?: number;
        requiredFields?: string;
        uniqueField?: string;
      };
      const expectedCount = Number(cfg.expectedCount ?? -1);
      const minCount = Number(cfg.minCount ?? -1);

      if (upstreamSchema) {
        const reqFields = String(cfg.requiredFields ?? '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        for (const rf of reqFields) {
          if (!upstreamSchema.itemFields.has(rf)) {
            issues.push({
              severity: 'warning',
              code: 'MISSING_UPSTREAM_FIELD',
              message: `Node "${node.label}" requires field "${rf}", which does not exist in upstream output.`,
              nodeId: node.id,
            });
          }
        }
        const uniqueField = String(cfg.uniqueField ?? '').trim();
        if (uniqueField && !upstreamSchema.itemFields.has(uniqueField)) {
          issues.push({
            severity: 'warning',
            code: 'MISSING_UPSTREAM_FIELD',
            message: `Node "${node.label}" uniqueField "${uniqueField}" does not exist in upstream output.`,
            nodeId: node.id,
          });
        }
      }

      if (expectedCount >= 0 && minCount >= 0 && expectedCount < minCount) {
        issues.push({
          severity: 'warning',
          code: 'INCOMPATIBLE_ASSERT_BOUNDS',
          message: `Node "${node.label}" has expectedCount (${expectedCount}) less than minCount (${minCount}).`,
          nodeId: node.id,
        });
      }

      // Walk upstream (through non-filtering pass-through nodes) to find deterministic data_generator count
      const visited = new Set<string>();
      const queue = [...upstreamIds];
      while (queue.length > 0) {
        const upId = queue.shift()!;
        if (visited.has(upId)) continue;
        visited.add(upId);
        const upNode = nodeMap.get(upId);
        if (!upNode) continue;
        if (upNode.type === 'data_generator') {
          const genCount = Number((upNode.config as { recordCount?: number })?.recordCount ?? 10);
          if (expectedCount >= 0 && genCount !== expectedCount) {
            issues.push({
              severity: 'warning',
              code: 'RECORD_COUNT_ASSERTION_MISMATCH',
              message: `Node "${node.label}" expects ${expectedCount} records, but upstream "${upNode.label}" generates ${genCount} records.`,
              nodeId: node.id,
            });
          }
          if (minCount >= 0 && genCount < minCount) {
            issues.push({
              severity: 'warning',
              code: 'RECORD_COUNT_MIN_VIOLATION',
              message: `Node "${node.label}" requires at least ${minCount} records, but upstream "${upNode.label}" generates ${genCount} records.`,
              nodeId: node.id,
            });
          }
        } else if (upNode.type === 'assert_data' || upNode.type === 'delay') {
          for (const prevId of incomingByTarget.get(upNode.id) ?? []) {
            queue.push(prevId);
          }
        }
      }
    }

    if (
      node.type === 'google_sheets_append_rows' ||
      node.type === 'google_sheets_update_rows' ||
      node.type === 'google_sheets_get_rows' ||
      node.type === 'google_sheets_find_rows'
    ) {
      const sheetIdStr = String(cfgObj.spreadsheetIdOrUrl ?? '').trim();
      const hasCreateUpstream = upstreamNodes.some((up) => up.type === 'google_sheets_create_spreadsheet');
      if (!sheetIdStr && !hasCreateUpstream) {
        issues.push({
          severity: 'warning',
          code: 'MISSING_SPREADSHEET_ID',
          message: `Node "${node.label}" has no spreadsheetIdOrUrl configured.`,
          nodeId: node.id,
        });
      }

      const rangeStr = String(cfgObj.range ?? '').trim();
      const bangIdx = rangeStr.indexOf('!');
      if (bangIdx > 0) {
        const tabPart = rangeStr.slice(0, bangIdx).trim();
        const cellPart = rangeStr.slice(bangIdx + 1).trim();
        const validCellRef = /^[A-Z]{1,3}\d*(:[A-Z]{1,3}\d*)?$/i.test(cellPart);
        if (validCellRef && /\s/.test(tabPart) && !(tabPart.startsWith("'") && tabPart.endsWith("'"))) {
          issues.push({
            severity: 'warning',
            code: 'UNQUOTED_SHEET_RANGE',
            message: `Node "${node.label}" range "${rangeStr}" contains spaces and must be quoted as '${tabPart}'!${cellPart}.`,
            nodeId: node.id,
          });
        }
      }
    }

    if (node.type === 'google_sheets_append_rows' || node.type === 'google_sheets_update_rows') {
      const cfg = (node.config ?? {}) as { valuesJson?: string; dedupeKeyField?: string };
      const valuesRaw = String(cfg.valuesJson ?? '').trim();

      if (node.type === 'google_sheets_append_rows') {
        const nonTriggerUpstreams = upstreamNodes.filter((up) => up.category !== 'trigger');
        if (nonTriggerUpstreams.length > 1 && valuesRaw === '{{input}}') {
          issues.push({
            severity: 'warning',
            code: 'AMBIGUOUS_UPSTREAM_INPUT',
            message: `Node "${node.label}" receives input from multiple upstream nodes while reading "{{input}}".`,
            nodeId: node.id,
          });
        }
        const dedupeKey = String(cfg.dedupeKeyField ?? '').trim();
        if (dedupeKey && upstreamSchema && !upstreamSchema.itemFields.has(dedupeKey)) {
          issues.push({
            severity: 'warning',
            code: 'MISSING_UPSTREAM_FIELD',
            message: `Node "${node.label}" dedupeKeyField "${dedupeKey}" does not exist in upstream output.`,
            nodeId: node.id,
          });
        }
      }
      if (!valuesRaw) {
        issues.push({
          severity: 'error',
          code: 'INVALID_SHEETS_VALUES',
          message: `Node "${node.label}" requires a JSON array or expression in valuesJson.`,
          nodeId: node.id,
        });
      } else if (!valuesRaw.includes('{{')) {
        try {
          const parsed = JSON.parse(valuesRaw);
          if (!Array.isArray(parsed)) {
            issues.push({
              severity: 'error',
              code: 'INVALID_SHEETS_VALUES',
              message: `Node "${node.label}" valuesJson must be a JSON array or {{expression}}.`,
              nodeId: node.id,
            });
          }
        } catch {
          issues.push({
            severity: 'error',
            code: 'INVALID_SHEETS_VALUES',
            message: `Node "${node.label}" valuesJson is neither valid JSON nor a {{expression}}.`,
            nodeId: node.id,
          });
        }
      } else if (valuesRaw === '{{input}}' && upstreamNodes.some((up) => up.type === 'ai_text_processor')) {
        issues.push({
          severity: 'warning',
          code: 'DATA_MAPPING_MISMATCH',
          message: `Node "${node.label}" reads "{{input}}" directly from AI Text Processor, which outputs "{ text }" rather than table rows. Add a JSON Parser or Data Transform node first.`,
          nodeId: node.id,
        });
      } else if (valuesRaw === '{{input.values}}') {
        for (const up of upstreamNodes) {
          if (up.type === 'data_transform') {
            const upCfg = (up.config ?? {}) as { mappingsJson?: string; arrayPath?: string };
            if (upCfg.arrayPath || (upCfg.mappingsJson && !upCfg.mappingsJson.includes('"values"'))) {
              issues.push({
                severity: 'warning',
                code: 'DATA_MAPPING_MISMATCH',
                message: `Node "${node.label}" reads "{{input.values}}", which may be undefined from "${up.label}". Use "{{input}}" when Data Transform outputs an array.`,
                nodeId: node.id,
              });
            }
          }
        }
      }
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  const BLOCKING_GRAPH_CODES = new Set([
    'MISSING_TRIGGER',
    'DISCONNECTED_NODE',
    'UNREACHABLE_NODE',
    'MISSING_SPREADSHEET_ID',
    'MISSING_REQUIRED_CONFIG',
    'PLACEHOLDER_VALUE',
  ]);
  const hasBlockingWarning = issues.some((i) => BLOCKING_GRAPH_CODES.has(i.code));
  const executionReady = !hasErrors && !hasBlockingWarning && nodes.length > 0 && triggers.length > 0;

  return {
    valid: !hasErrors,
    executionReady,
    issues,
    stats: {
      nodeCount: nodes.length,
      edgeCount: edges.length,
      triggerCount: triggers.length,
      maxDepth,
    },
  };
}

export interface WorkflowBlocker {
  nodeId?: string;
  nodeLabel: string;
  category: 'credential' | 'config' | 'graph';
  code: string;
  field?: string;
  message: string;
  provider?: string;
}

export function findWorkflowBlockers(
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  credentials: Array<{
    id: string;
    provider: string;
    healthStatus?: string;
    lastError?: string | null;
  }> = [],
  options: { allowServerGeminiKey?: boolean } = {},
): WorkflowBlocker[] {
  const blockers: WorkflowBlocker[] = [];
  const seen = new Set<string>();
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const credMap = new Map(credentials.map((c) => [c.id, c]));

  const pushBlocker = (b: WorkflowBlocker) => {
    const key = `${b.code}:${b.nodeId ?? 'graph'}:${b.field ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    blockers.push(b);
  };

  if (nodes.length === 0) {
    pushBlocker({
      nodeLabel: 'Workflow',
      category: 'graph',
      code: 'EMPTY_WORKFLOW',
      message: 'Add at least a Trigger and Action step before activating or running.',
    });
    return blockers;
  }

  const validation = validateWorkflowGraph(nodes, edges);
  const blockerCodes = new Set([
    'MISSING_TRIGGER',
    'DISCONNECTED_NODE',
    'UNREACHABLE_NODE',
    'MISSING_SPREADSHEET_ID',
    'MISSING_REQUIRED_CONFIG',
    'PLACEHOLDER_VALUE',
  ]);

  for (const issue of validation.issues) {
    if (issue.code === 'MISSING_CREDENTIAL') continue;
    if (issue.severity === 'error' || blockerCodes.has(issue.code)) {
      const node = issue.nodeId ? nodeMap.get(issue.nodeId) : undefined;
      pushBlocker({
        nodeId: issue.nodeId,
        nodeLabel: node?.label ?? 'Workflow Graph',
        category: issue.severity === 'error' && !node ? 'graph' : 'config',
        code: issue.code,
        message: issue.message,
      });
    }
  }

  for (const node of nodes) {
    const def = getNodeDefinition(node.type);
    const cfg = (node.config ?? {}) as Record<string, unknown>;

    if (node.type === 'http_request') {
      const urlVal = String(cfg.url ?? '').trim();
      if (/\b(?:api\.)?example\.(?:com|org|net)\b/i.test(urlVal)) {
        pushBlocker({
          nodeId: node.id,
          nodeLabel: node.label,
          category: 'config',
          code: 'PLACEHOLDER_VALUE',
          field: 'url',
          message: `Node "${node.label}" uses placeholder URL "${urlVal}". Replace it with a real endpoint URL.`,
        });
      }
    }

    if (def?.requiresCredential && def.credentialProvider) {
      const attached = node.credentialId ? credMap.get(node.credentialId) : undefined;
      if (!node.credentialId) {
        if (
          node.type === 'ai_text_processor' &&
          (options.allowServerGeminiKey ||
            credentials.some(
              (c) =>
                c.provider === 'gemini' && (!c.healthStatus || c.healthStatus === 'HEALTHY'),
            ))
        ) {
          continue;
        }
        pushBlocker({
          nodeId: node.id,
          nodeLabel: node.label,
          category: 'credential',
          code: 'MISSING_CREDENTIAL',
          provider: def.credentialProvider,
          message: `Node "${node.label}" requires a connected ${def.credentialProvider.replace('_', ' ')} account.`,
        });
      } else if (!attached) {
        pushBlocker({
          nodeId: node.id,
          nodeLabel: node.label,
          category: 'credential',
          code: 'CREDENTIAL_NOT_FOUND',
          provider: def.credentialProvider,
          message: `Credential selected on "${node.label}" no longer exists in this workspace.`,
        });
      } else if (attached.healthStatus && attached.healthStatus !== 'HEALTHY') {
        pushBlocker({
          nodeId: node.id,
          nodeLabel: node.label,
          category: 'credential',
          code: 'CREDENTIAL_UNHEALTHY',
          provider: def.credentialProvider,
          message:
            attached.lastError ||
            `Credential on "${node.label}" is ${attached.healthStatus.toLowerCase()}. Please reconnect it.`,
        });
      }
    }
  }

  return blockers;
}

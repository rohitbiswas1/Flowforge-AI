import type { WorkflowEdge, WorkflowNode } from './schemas.js';
import { getNodeDefinition } from './nodes.js';
import { isUnsafePathSyntax } from './mapping.js';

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
  };

  for (const node of nodes) {
    const upstreamIds = incomingByTarget.get(node.id) ?? [];
    const upstreamNodes = upstreamIds
      .map((id) => nodeMap.get(id))
      .filter((n): n is WorkflowNode => Boolean(n));

    // Validate plain path fields do not contain {{...}} template or $ JSONPath syntax
    const cfgObj = (node.config ?? {}) as Record<string, unknown>;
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
      for (const up of upstreamNodes) {
        const expectedField = KNOWN_ARRAY_OUTPUT_FIELD[up.type];
        if (expectedField && mappingsText.includes('$.records')) {
          issues.push({
            severity: 'warning',
            code: 'INCOMPATIBLE_FIELD_PATH',
            message: `Node "${node.label}" references "$.records", but upstream "${up.label}" outputs "${expectedField}".`,
            nodeId: node.id,
          });
        }
      }
    }

    if (node.type === 'assert_data') {
      const cfg = (node.config ?? {}) as {
        expectedCount?: number;
        minCount?: number;
      };
      const expectedCount = Number(cfg.expectedCount ?? -1);
      const minCount = Number(cfg.minCount ?? -1);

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

    if (node.type === 'google_sheets_append_rows' || node.type === 'google_sheets_update_rows') {
      const cfg = (node.config ?? {}) as { valuesJson?: string };
      const valuesRaw = String(cfg.valuesJson ?? '').trim();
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
  const executionReady = !hasErrors && nodes.length > 0 && triggers.length > 0;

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

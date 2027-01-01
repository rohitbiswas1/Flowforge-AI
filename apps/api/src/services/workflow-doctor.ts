import {
  getNodeDefinition,
  validateWorkflowGraph,
  type DiagnosticFinding,
  type WorkflowDiagnosticReport,
  type WorkflowGraph,
  type WorkflowNode,
} from '@flowforge/shared';
import { prisma } from '@flowforge/database';
import { redactSecrets } from '../engine/redact.js';

export interface DoctorExecutionContext {
  id: string;
  status: string;
  errorMessage: string | null;
  metadata?: unknown;
  nodeExecutions: Array<{
    nodeKey: string;
    nodeType: string;
    status: string;
    durationMs: number | null;
    inputJson: unknown;
    outputJson: unknown;
    errorJson: unknown;
    logsJson: unknown;
  }>;
}

export interface DoctorCredentialHealth {
  id: string;
  name: string;
  provider: string;
  healthStatus: string;
  lastError: string | null;
  tokenExpiresAt: Date | null;
}

export interface DoctorSimulationContext {
  status: 'SUCCESS' | 'FAILED';
  workflowRevision?: number;
  validationFailures?: string[];
  nodeResults?: Array<{
    nodeId: string;
    nodeType: string;
    label: string;
    status: 'SUCCESS' | 'FAILED' | 'SKIPPED';
    errorMessage?: string;
  }>;
}

const SHEET_RANGE_REGEX = /^([^!]+!)?[A-Z]{1,3}\d*(:[A-Z]{1,3}\d*)?$/i;

function safeEvidence(raw: unknown): string {
  const redacted = redactSecrets(raw);
  const str = typeof redacted === 'string' ? redacted : JSON.stringify(redacted);
  return str.length > 400 ? `${str.slice(0, 397)}...` : str;
}

function canonicalFindingKey(code: string, nodeKey: string, rootCause: string): string {
  if (
    code === 'RECORD_COUNT_ASSERTION_MISMATCH' ||
    code === 'RECORD_COUNT_MIN_VIOLATION' ||
    code === 'UNEXPECTED_RECORD_COUNT'
  ) {
    return `record_count:${nodeKey}`;
  }
  if (
    code === 'MISSING_CREDENTIAL' ||
    code === 'CREDENTIAL_NOT_FOUND' ||
    code === 'OAUTH_TOKEN_REVOKED' ||
    code === 'EXPIRED_OR_INVALID_TOKEN'
  ) {
    return `credential:${nodeKey}`;
  }
  if (code === 'UNQUOTED_SHEET_RANGE' || code === 'INVALID_SPREADSHEET_RANGE') {
    return `sheet_range:${nodeKey}`;
  }
  if (code === 'INVALID_NODE_CONFIG' || code === 'INVALID_STATIC_JSON') {
    return `node_config:${nodeKey}:${rootCause.includes('sampleInputJson') ? 'sampleInputJson' : rootCause.slice(0, 30)}`;
  }
  return `${code}:${nodeKey}`;
}

function addFinding(
  findings: DiagnosticFinding[],
  seenKeys: Set<string>,
  finding: Omit<DiagnosticFinding, 'id'>,
) {
  const nodeKey = finding.affectedNodeId ?? 'graph';
  const key = canonicalFindingKey(finding.code, nodeKey, finding.rootCause);
  if (seenKeys.has(key)) return;

  if (
    finding.code === 'NODE_RUNTIME_FAILURE' &&
    findings.some(
      (f) =>
        f.affectedNodeId === finding.affectedNodeId &&
        (f.severity === 'critical' || f.severity === 'error'),
    )
  ) {
    return;
  }

  seenKeys.add(key);
  findings.push({
    id: `diag-${findings.length + 1}-${finding.code.toLowerCase()}`,
    ...finding,
  });
}

function solutionForMappingOrConfigIssue(code: string, message: string, fallback: string): string {
  switch (code) {
    case 'MISSING_SPREADSHEET_ID':
      return 'Paste your target Google Spreadsheet ID or URL in the node configuration (or connect a Create Spreadsheet step upstream).';
    case 'UNQUOTED_SHEET_RANGE':
      return 'Wrap sheet tab names that contain spaces in single quotes, e.g. \'GitHub Issues\'!A:D.';
    case 'MISSING_REQUIRED_CONFIG':
      if (/owner/i.test(message)) return 'Enter the GitHub repository owner and name (e.g., owner/repo) in Node Inspector.';
      if (/url/i.test(message)) return 'Enter a valid public https:// API URL in the HTTP Request node.';
      if (/recipient|"to"/i.test(message)) return 'Enter the recipient email address and subject line in Node Inspector.';
      if (/chatId/i.test(message)) return 'Enter your Telegram Chat ID in Node Inspector.';
      return 'Fill in all required fields highlighted in Node Inspector.';
    case 'PLACEHOLDER_VALUE':
      return 'Replace placeholder values (such as example.com or YOUR_SPREADSHEET_ID) with real values.';
    case 'INCOMPATIBLE_PATH_SYNTAX':
      return 'Use a plain dot/bracket path (e.g. "records") instead of {{...}} or $ template syntax.';
    case 'UNRESOLVABLE_EXPRESSION':
    case 'INVALID_EXPRESSION':
      return 'Fix the template expression to reference valid upstream fields like {{input}} or {{nodes.<id>.<field>}}.';
    default:
      return fallback;
  }
}

export function diagnoseWorkflow(params: {
  workflowId?: string;
  workflowName?: string;
  workflowDescription?: string | null;
  workflowRevision?: number;
  graph: WorkflowGraph;
  execution?: DoctorExecutionContext | null;
  simulation?: DoctorSimulationContext | null;
  credentials?: DoctorCredentialHealth[];
  recentRevisionConflicts?: number;
}): WorkflowDiagnosticReport {
  const { graph, execution, simulation, credentials = [], recentRevisionConflicts = 0 } = params;
  const findings: DiagnosticFinding[] = [];
  const seen = new Set<string>();
  const nodeMap = new Map<string, WorkflowNode>(graph.nodes.map((n) => [n.id, n]));
  const credMap = new Map<string, DoctorCredentialHealth>(credentials.map((c) => [c.id, c]));

  // Evaluate credential health first so Step 1 static validation doesn't create duplicate credential warnings
  const allowServerGeminiKey = Boolean(process.env.GEMINI_DEFAULT_API_KEY?.trim());
  for (const node of graph.nodes) {
    const def = getNodeDefinition(node.type);
    if (!def?.requiresCredential) continue;
    const provider = def.credentialProvider ?? 'provider';
    const matchingCreds = credentials
      .filter((c) => c.provider === provider)
      .map((c) => ({ id: c.id, name: c.name, healthStatus: c.healthStatus }));
    const healthyOptions = matchingCreds.filter((c) => c.healthStatus === 'HEALTHY');
    const credentialFix =
      matchingCreds.length > 0 ? { nodeId: node.id, provider, options: matchingCreds } : undefined;

    if (!node.credentialId) {
      if (
        node.type === 'ai_text_processor' &&
        (allowServerGeminiKey ||
          credentials.some((c) => c.provider === 'gemini' && c.healthStatus === 'HEALTHY'))
      ) {
        continue;
      }
      addFinding(findings, seen, {
        code: 'MISSING_CREDENTIAL',
        severity: 'error',
        category: 'credentials',
        affectedNodeId: node.id,
        affectedNodeLabel: node.label,
        rootCause: `Node "${node.label}" requires a ${provider} credential but none is attached.`,
        evidence: `credentialId is empty on ${node.type}.`,
        recommendedSolution:
          healthyOptions.length > 0
            ? `Select a connected ${provider} credential below and click Apply Credential.`
            : `Connect or attach a valid ${provider} credential in the Node Inspector.`,
        autoFixAvailable: healthyOptions.length > 0,
        ...(credentialFix ? { credentialFix } : {}),
      });
    } else {
      const cred = credMap.get(node.credentialId);
      if (!cred) {
        addFinding(findings, seen, {
          code: 'CREDENTIAL_NOT_FOUND',
          severity: 'error',
          category: 'credentials',
          affectedNodeId: node.id,
          affectedNodeLabel: node.label,
          rootCause: `Attached credential (${node.credentialId}) no longer exists in this workspace.`,
          evidence: `credentialId=${node.credentialId}`,
          recommendedSolution:
            healthyOptions.length > 0
              ? `Select a connected ${provider} credential below and click Apply Credential.`
              : 'Select or connect an active workspace credential on this node.',
          autoFixAvailable: healthyOptions.length > 0,
          ...(credentialFix ? { credentialFix } : {}),
        });
      } else if (
        cred.healthStatus === 'REVOKED' ||
        cred.healthStatus === 'EXPIRED' ||
        cred.healthStatus === 'INVALID' ||
        cred.healthStatus === 'INSUFFICIENT_SCOPES' ||
        (cred.tokenExpiresAt && cred.tokenExpiresAt.getTime() < Date.now())
      ) {
        const isRevoked = cred.healthStatus === 'REVOKED';
        addFinding(findings, seen, {
          code: isRevoked ? 'OAUTH_TOKEN_REVOKED' : 'EXPIRED_OR_INVALID_TOKEN',
          severity: 'error',
          category: 'credentials',
          affectedNodeId: node.id,
          affectedNodeLabel: node.label,
          rootCause: isRevoked
            ? `Credential "${cred.name}" was revoked and can no longer auto-refresh.`
            : `Credential "${cred.name}" is ${cred.healthStatus} or expired.`,
          evidence: safeEvidence(cred.lastError ?? cred.tokenExpiresAt?.toISOString() ?? cred.healthStatus),
          recommendedSolution: isRevoked
            ? 'Reconnect your account in Credentials to issue a new token.'
            : 'Reconnect or verify the credential in Credentials.',
          autoFixAvailable: healthyOptions.length > 0,
          ...(credentialFix ? { credentialFix } : {}),
        });
      }
    }
  }

  // 1. Static graph validation (invalid node configs, unsupported node types, data mappings, cycles)
  const validation = validateWorkflowGraph(graph.nodes, graph.edges);
  for (const issue of validation.issues) {
    if (issue.code === 'MISSING_CREDENTIAL') continue; // handled deterministically above with credential health context
    const node = issue.nodeId ? nodeMap.get(issue.nodeId) : undefined;
    if (issue.code === 'INVALID_NODE_TYPE') {
      addFinding(findings, seen, {
        code: 'UNSUPPORTED_NODE_TYPE',
        severity: 'critical',
        category: 'config',
        affectedNodeId: node?.id,
        affectedNodeLabel: node?.label,
        rootCause: issue.message,
        evidence: `Node type "${node?.type ?? 'unknown'}" is not in NODE_REGISTRY.`,
        recommendedSolution: 'Replace the unsupported node with a registered FlowForge node.',
        autoFixAvailable: true,
      });
    } else if (issue.code === 'INVALID_NODE_CONFIG') {
      if (issue.message.includes('sampleInputJson') || issue.message.includes('Sample Input JSON')) {
        continue; // Step 2 emits the dedicated INVALID_STATIC_JSON finding with parse error evidence
      }
      addFinding(findings, seen, {
        code: 'INVALID_NODE_CONFIG',
        severity: 'error',
        category: 'config',
        affectedNodeId: node?.id,
        affectedNodeLabel: node?.label,
        rootCause: issue.message,
        evidence: safeEvidence(node?.config ?? {}),
        recommendedSolution: 'Update the node configuration fields to satisfy schema validation.',
        autoFixAvailable: true,
      });
    } else if (
      issue.code === 'INCOMPATIBLE_FIELD_PATH' ||
      issue.code === 'INCOMPATIBLE_PATH_SYNTAX' ||
      issue.code === 'DATA_MAPPING_MISMATCH' ||
      issue.code === 'INVALID_SHEETS_VALUES' ||
      issue.code === 'UNRESOLVABLE_EXPRESSION' ||
      issue.code === 'INVALID_EXPRESSION' ||
      issue.code === 'WRONG_ARRAY_PATH' ||
      issue.code === 'MISSING_UPSTREAM_FIELD' ||
      issue.code === 'AMBIGUOUS_UPSTREAM_INPUT' ||
      issue.code === 'UNQUOTED_SHEET_RANGE' ||
      issue.code === 'MISSING_REQUIRED_CONFIG' ||
      issue.code === 'PLACEHOLDER_VALUE' ||
      issue.code === 'MISSING_SPREADSHEET_ID'
    ) {
      const fallbackSolution =
        'Align upstream output field paths (e.g. arrayPath / {{input}}) with downstream node expectations.';
      addFinding(findings, seen, {
        code: issue.code,
        severity: issue.severity === 'error' ? 'error' : 'warning',
        category:
          issue.code === 'MISSING_SPREADSHEET_ID' || issue.code === 'UNQUOTED_SHEET_RANGE'
            ? 'sheets'
            : issue.code === 'MISSING_REQUIRED_CONFIG' || issue.code === 'PLACEHOLDER_VALUE'
              ? 'config'
              : 'mapping',
        affectedNodeId: node?.id,
        affectedNodeLabel: node?.label,
        rootCause: issue.message,
        evidence: safeEvidence(node?.config ?? {}),
        recommendedSolution: solutionForMappingOrConfigIssue(
          issue.code,
          issue.message,
          fallbackSolution,
        ),
        autoFixAvailable: issue.code !== 'MISSING_SPREADSHEET_ID' && issue.code !== 'MISSING_REQUIRED_CONFIG',
      });
    } else if (
      issue.code === 'RECORD_COUNT_ASSERTION_MISMATCH' ||
      issue.code === 'RECORD_COUNT_MIN_VIOLATION' ||
      issue.code === 'INCOMPATIBLE_ASSERT_BOUNDS'
    ) {
      const m =
        /expects\s+(\d+)\s+records.*generates\s+(\d+)\s+records/i.exec(issue.message) ??
        /requires at least\s+(\d+)\s+records.*generates\s+(\d+)\s+records/i.exec(issue.message);
      const expectedCount = m ? Number(m[1]) : undefined;
      const actualCount = m ? Number(m[2]) : undefined;
      const recommendation =
        issue.code === 'RECORD_COUNT_ASSERTION_MISMATCH' &&
        expectedCount !== undefined &&
        actualCount !== undefined
          ? `Change expectedCount on "${node?.label ?? 'Assert Data'}" from ${expectedCount} to ${actualCount} (or adjust the upstream Data Generator recordCount to ${expectedCount}).`
          : issue.code === 'RECORD_COUNT_MIN_VIOLATION' &&
              expectedCount !== undefined &&
              actualCount !== undefined
            ? `Lower minCount on "${node?.label ?? 'Assert Data'}" to ${actualCount} or increase the upstream Data Generator recordCount to at least ${expectedCount}.`
            : `Ensure expectedCount is greater than or equal to minCount on "${node?.label ?? 'Assert Data'}".`;

      addFinding(findings, seen, {
        code: issue.code,
        severity: 'error',
        category: 'data',
        affectedNodeId: node?.id,
        affectedNodeLabel: node?.label,
        expectedCount,
        actualCount,
        rootCause: issue.message,
        evidence: safeEvidence(node?.config ?? {}),
        recommendedSolution: recommendation,
        autoFixAvailable: true,
      });
    } else {
      addFinding(findings, seen, {
        code: issue.code,
        severity: issue.severity === 'error' ? 'error' : 'warning',
        category: 'config',
        affectedNodeId: node?.id,
        affectedNodeLabel: node?.label,
        rootCause: issue.message,
        evidence: `Graph validation ${issue.severity} (${issue.code})`,
        recommendedSolution:
          issue.code === 'DISCONNECTED_NODE' || issue.code === 'UNREACHABLE_NODE'
            ? 'Connect this node to an upstream step or remove it from the canvas.'
            : issue.code === 'MISSING_TRIGGER'
              ? 'Add a Manual, Schedule, or Webhook trigger at the start of the workflow.'
              : 'Fix this validation issue in the visual workflow editor.',
        autoFixAvailable: true,
      });
    }
  }

  // 2. Per-node deep inspection (Google Sheets ranges, dedupe keys, JSON configs, bulk record counts)
  for (const node of graph.nodes) {
    const cfg = (node.config ?? {}) as Record<string, unknown>;

    // Incorrect Google Sheets range
    if (node.type.startsWith('google_sheets_') && typeof cfg.range === 'string') {
      const range = cfg.range.trim();
      if (!range || !SHEET_RANGE_REGEX.test(range)) {
        addFinding(findings, seen, {
          code: 'INVALID_SPREADSHEET_RANGE',
          severity: 'error',
          category: 'sheets',
          affectedNodeId: node.id,
          affectedNodeLabel: node.label,
          rootCause: `Invalid Google Sheets A1 range "${range}" on "${node.label}".`,
          evidence: `range="${range}"`,
          recommendedSolution: 'Use valid A1 notation such as "Sheet1!A:F" or "Bulk_Test!A1:F300".',
          autoFixAvailable: true,
        });
      }
    }

    // Duplicate prevention check on google_sheets_append_rows
    if (node.type === 'google_sheets_append_rows' && !String(cfg.dedupeKeyField ?? '').trim()) {
      addFinding(findings, seen, {
        code: 'MISSING_DEDUPE_KEY',
        severity: 'warning',
        category: 'data',
        affectedNodeId: node.id,
        affectedNodeLabel: node.label,
        rootCause: `Node "${node.label}" has no dedupeKeyField configured.`,
        evidence: 'Repeated executions may insert duplicate rows into Google Sheets.',
        recommendedSolution: 'Set dedupeKeyField (e.g. "sha", "id", or "Name") for persistent duplicate prevention.',
        autoFixAvailable: true,
      });
    }

    // Static JSON validation inside manual_trigger / data_transform / data_generator
    for (const jsonField of ['sampleInputJson', 'mappingsJson', 'defaultsJson', 'fieldsJson']) {
      if (typeof cfg[jsonField] === 'string' && cfg[jsonField].trim()) {
        try {
          JSON.parse(cfg[jsonField] as string);
        } catch (err) {
          addFinding(findings, seen, {
            code: 'INVALID_STATIC_JSON',
            severity: 'error',
            category: 'config',
            affectedNodeId: node.id,
            affectedNodeLabel: node.label,
            rootCause: `Malformed JSON in "${jsonField}" on "${node.label}".`,
            evidence: safeEvidence((err as Error).message),
            recommendedSolution: `Fix JSON syntax in ${jsonField} or use AI Repair.`,
            autoFixAvailable: true,
          });
        }
      }
    }

    // Bulk count mismatch heuristic (e.g. workflow name/description asks for 199 records, but manual_trigger has 1 sample record without data_generator)
    const goalText = `${params.workflowName ?? ''} ${params.workflowDescription ?? ''}`;
    const countMatch = /\b(\d{2,5})\s+records?\b/i.exec(goalText);
    if (
      countMatch &&
      node.type === 'manual_trigger' &&
      !graph.nodes.some((n) => n.type === 'data_generator')
    ) {
      const targetCount = Number(countMatch[1]);
      if (targetCount > 10) {
        addFinding(findings, seen, {
          code: 'UNEXPECTED_RECORD_COUNT_DESIGN',
          severity: 'warning',
          category: 'data',
          affectedNodeId: node.id,
          affectedNodeLabel: node.label,
          rootCause: `Workflow targets ${targetCount} records, but lacks a native Data Generator node.`,
          evidence: `Static sampleInputJson or AI text generation often truncates or emits only 1 record.`,
          recommendedSolution: `Insert a Data Generator node configured for ${targetCount} records and an Assert / Validate Data node.`,
          autoFixAvailable: true,
        });
      }
    }
  }

  // 3. Revision conflicts
  if (recentRevisionConflicts > 0) {
    addFinding(findings, seen, {
      code: 'REVISION_CONFLICT_DETECTED',
      severity: 'warning',
      category: 'runtime',
      rootCause: `${recentRevisionConflicts} optimistic concurrency revision conflict(s) detected recently.`,
      evidence: 'Another tab or collaborator updated the workflow draft concurrently.',
      recommendedSolution: 'Reload the latest workflow revision before applying edits or repairs.',
      autoFixAvailable: false,
    });
  }

  // 4. Execution-level & node-execution diagnostics
  if (execution) {
    if (execution.status === 'FAILED' || execution.status === 'TIMED_OUT') {
      const errMsg = execution.errorMessage ?? 'Workflow execution failed.';
      const lower = errMsg.toLowerCase();

      if (lower.includes('maxpayloadbytes') || lower.includes('payload')) {
        addFinding(findings, seen, {
          code: 'PAYLOAD_LIMIT_VIOLATION',
          severity: 'error',
          category: 'runtime',
          rootCause: 'Execution exceeded configured payload size limit.',
          evidence: safeEvidence(errMsg),
          recommendedSolution: 'Reduce batch/record count or increase maxPayloadBytes in execution limits.',
          autoFixAvailable: true,
        });
      }
    }

    for (const ne of execution.nodeExecutions) {
      const node = nodeMap.get(ne.nodeKey);
      const errObj = ne.errorJson as { message?: string } | null;
      const errMsg = errObj?.message ?? '';
      const lowerErr = errMsg.toLowerCase();
      const outObj = (ne.outputJson && typeof ne.outputJson === 'object'
        ? (ne.outputJson as Record<string, unknown>)
        : null);

      // AI response truncation
      if (
        outObj?.finishReason === 'MAX_TOKENS' ||
        lowerErr.includes('max_tokens') ||
        lowerErr.includes('truncated')
      ) {
        addFinding(findings, seen, {
          code: 'AI_RESPONSE_TRUNCATED',
          severity: 'error',
          category: 'ai',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `AI output on "${node?.label ?? ne.nodeKey}" was truncated (finishReason: MAX_TOKENS).`,
          evidence: safeEvidence(errMsg || outObj),
          recommendedSolution:
            'Replace bulk AI JSON generation with the native Data Generator node or reduce output size.',
          autoFixAvailable: true,
        });
      }

      // JSON parsing failure
      if (lowerErr.includes('parse json') || lowerErr.includes('not a json string') || lowerErr.includes('invalid json')) {
        addFinding(findings, seen, {
          code: 'JSON_PARSE_FAILURE',
          severity: 'error',
          category: 'mapping',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `JSON parsing failed on "${node?.label ?? ne.nodeKey}".`,
          evidence: safeEvidence(errMsg),
          recommendedSolution:
            'Verify upstream output format (or AI truncation) and ensure json_parser.inputField matches the upstream field.',
          autoFixAvailable: true,
        });
      }

      // Rate limit or network failure
      if (
        lowerErr.includes('429') ||
        lowerErr.includes('rate limit') ||
        lowerErr.includes('econnrefused') ||
        lowerErr.includes('etimedout') ||
        lowerErr.includes('fetch failed') ||
        lowerErr.includes('503')
      ) {
        addFinding(findings, seen, {
          code: 'API_RATE_LIMIT_OR_NETWORK',
          severity: 'error',
          category: 'network',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `External API rate limit or network error on "${node?.label ?? ne.nodeKey}".`,
          evidence: safeEvidence(errMsg),
          recommendedSolution: 'Use bounded batches, add a Delay node, or retry after the provider cooldown.',
          autoFixAvailable: false,
        });
      }

      // Spreadsheet range failure
      if (lowerErr.includes('unable to parse range') || lowerErr.includes('requested entity was not found')) {
        addFinding(findings, seen, {
          code: 'SPREADSHEET_RANGE_OR_ID_ERROR',
          severity: 'error',
          category: 'sheets',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `Google Sheets rejected the spreadsheet ID or range on "${node?.label ?? ne.nodeKey}".`,
          evidence: safeEvidence(errMsg),
          recommendedSolution: 'Verify the spreadsheetIdOrUrl and ensure the target sheet tab name exists in the range (e.g. Bulk_Test!A:F).',
          autoFixAvailable: true,
        });
      }

      // Unexpected record count / assertion failure
      if (lowerErr.includes('data assertion failed') || lowerErr.includes('expected exactly') || lowerErr.includes('expected at least')) {
        const matchNums = errMsg.match(/(\d+)\s+records?,\s+got\s+(\d+)/i);
        const expectedCount = matchNums ? Number(matchNums[1]) : undefined;
        const actualCount = matchNums ? Number(matchNums[2]) : undefined;
        addFinding(findings, seen, {
          code: 'UNEXPECTED_RECORD_COUNT',
          severity: 'critical',
          category: 'data',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          expectedCount,
          actualCount,
          rootCause: `Data validation assertion failed on "${node?.label ?? ne.nodeKey}".`,
          evidence: safeEvidence(errMsg),
          recommendedSolution:
            expectedCount !== undefined && actualCount !== undefined
              ? `Change expectedCount on "${node?.label ?? ne.nodeKey}" from ${expectedCount} to ${actualCount} (or update upstream generator to emit ${expectedCount} records).`
              : 'Ensure upstream Data Generator / Transform produces the expected record count and required unique fields.',
          autoFixAvailable: true,
        });
      }

      // Duplicate records skipped completely
      const metrics = outObj?.metrics as
        | { fetched?: number; inserted?: number; skipped?: number }
        | undefined;
      if (metrics && (metrics.skipped ?? 0) > 0 && (metrics.inserted ?? 0) === 0) {
        addFinding(findings, seen, {
          code: 'ALL_RECORDS_SKIPPED_AS_DUPLICATES',
          severity: 'info',
          category: 'data',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `All ${metrics.skipped} record(s) on "${node?.label ?? ne.nodeKey}" were skipped by persistent deduplication.`,
          evidence: safeEvidence(metrics),
          recommendedSolution: 'This is expected for idempotent re-runs. Use new unique keys if you intend to insert fresh rows.',
          autoFixAvailable: false,
        });
      }

      // Generic failed node fallback
      if (ne.status === 'FAILED' && errMsg) {
        addFinding(findings, seen, {
          code: 'NODE_RUNTIME_FAILURE',
          severity: 'error',
          category: 'runtime',
          affectedNodeId: ne.nodeKey,
          affectedNodeLabel: node?.label ?? ne.nodeKey,
          rootCause: `Node "${node?.label ?? ne.nodeKey}" failed during execution.`,
          evidence: safeEvidence(errMsg),
          recommendedSolution: 'Inspect the node configuration, input mapping, and redacted error details.',
          autoFixAvailable: true,
        });
      }
    }
  }

  // 5. Revision-matched simulation diagnostics (even when no real execution has occurred)
  const simRevisionMatches =
    !simulation?.workflowRevision ||
    !params.workflowRevision ||
    simulation.workflowRevision === params.workflowRevision;

  if (simulation && simRevisionMatches && simulation.status === 'FAILED') {
    for (const nr of simulation.nodeResults ?? []) {
      if (nr.status !== 'FAILED' || !nr.errorMessage) continue;
      const errMsg = nr.errorMessage;
      const lower = errMsg.toLowerCase();
      if (lower.includes('data assertion failed') || lower.includes('expected exactly') || lower.includes('expected at least')) {
        const matchNums = errMsg.match(/(\d+)\s+records?,\s+got\s+(\d+)/i);
        const expectedCount = matchNums ? Number(matchNums[1]) : undefined;
        const actualCount = matchNums ? Number(matchNums[2]) : undefined;
        addFinding(findings, seen, {
          code: 'UNEXPECTED_RECORD_COUNT',
          severity: 'error',
          category: 'data',
          affectedNodeId: nr.nodeId,
          affectedNodeLabel: nr.label,
          expectedCount,
          actualCount,
          rootCause: `Simulation failed on "${nr.label}": ${errMsg}`,
          evidence: safeEvidence(errMsg),
          recommendedSolution:
            expectedCount !== undefined && actualCount !== undefined
              ? `Change expectedCount on "${nr.label}" from ${expectedCount} to ${actualCount} (or adjust upstream Data Generator recordCount to ${expectedCount}).`
              : 'Fix the assertion criteria or upstream record generation.',
          autoFixAvailable: true,
        });
      } else {
        addFinding(findings, seen, {
          code: 'NODE_RUNTIME_FAILURE',
          severity: 'error',
          category: 'runtime',
          affectedNodeId: nr.nodeId,
          affectedNodeLabel: nr.label,
          rootCause: `Simulation failed on "${nr.label}": ${errMsg}`,
          evidence: safeEvidence(errMsg),
          recommendedSolution: 'Inspect the node configuration and upstream input in the Simulator.',
          autoFixAvailable: true,
        });
      }
    }
  }

  const summary = {
    critical: findings.filter((f) => f.severity === 'critical').length,
    error: findings.filter((f) => f.severity === 'error').length,
    warning: findings.filter((f) => f.severity === 'warning').length,
    info: findings.filter((f) => f.severity === 'info').length,
  };

  const penalty = summary.critical * 35 + summary.error * 20 + summary.warning * 8;
  const healthScore = Math.max(0, Math.min(100, 100 - penalty));
  const status: WorkflowDiagnosticReport['status'] =
    summary.critical > 0 || summary.error > 0
      ? 'unhealthy'
      : summary.warning > 0
        ? 'warnings'
        : 'healthy';

  return {
    workflowId: params.workflowId,
    executionId: execution?.id,
    workflowRevision: params.workflowRevision,
    analyzedAt: new Date().toISOString(),
    healthScore,
    status,
    summary,
    findings,
  };
}

export async function loadDoctorContextFromDb(params: {
  workspaceId: string;
  workflowId?: string;
  executionId?: string;
}) {
  const credentials = await prisma.credential.findMany({
    where: { workspaceId: params.workspaceId },
    select: {
      id: true,
      name: true,
      provider: true,
      healthStatus: true,
      lastError: true,
      tokenExpiresAt: true,
    },
  });

  let execution: DoctorExecutionContext | null = null;
  let workflowId = params.workflowId;

  if (params.executionId) {
    const exec = await prisma.execution.findFirst({
      where: { id: params.executionId, workspaceId: params.workspaceId },
      include: { nodeExecutions: true },
    });
    if (exec) {
      execution = exec;
      workflowId = workflowId ?? exec.workflowId;
    }
  }

  const workflow = workflowId
    ? await prisma.workflow.findFirst({
        where: { id: workflowId, workspaceId: params.workspaceId },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      })
    : null;

  // If no explicit executionId was requested, surface the latest failed execution or
  // revision-matched failed simulation for this workflow.
  if (!execution && workflow) {
    const latestCandidate = await prisma.execution.findFirst({
      where: {
        workflowId: workflow.id,
        workspaceId: params.workspaceId,
        status: { in: ['FAILED', 'TIMED_OUT'] },
      },
      orderBy: { startedAt: 'desc' },
      include: { nodeExecutions: true },
    });
    if (latestCandidate) {
      const meta = (latestCandidate.metadata ?? {}) as { workflowRevision?: number };
      const isFreshSimulation =
        latestCandidate.isSimulation &&
        (meta.workflowRevision === workflow.revision ||
          (!meta.workflowRevision && latestCandidate.startedAt >= workflow.updatedAt));
      const isCurrentVersionFailure =
        !latestCandidate.isSimulation &&
        workflow.currentVersionId === latestCandidate.workflowVersionId;
      if (isFreshSimulation || isCurrentVersionFailure) {
        execution = latestCandidate;
      }
    }
  }

  const recentRevisionConflicts = workflowId
    ? await prisma.auditLog.count({
        where: {
          workspaceId: params.workspaceId,
          resourceId: workflowId,
          action: 'workflow.revision_conflict',
          createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      })
    : 0;

  return { workflow, execution, credentials, recentRevisionConflicts };
}

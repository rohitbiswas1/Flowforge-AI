import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { prisma } from '@flowforge/database';
import {
  extractMappableFields,
  previewSafeExpression,
  resolveMappedValueForField,
  validateWorkflowGraph,
  type WorkflowGraph,
} from '@flowforge/shared';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { diagnoseWorkflow } from './services/workflow-doctor.js';
import { explainAndEstimateWorkflow } from './services/workflow-explainer.js';
import { simulateWorkflowDag } from './engine/simulator.js';
import { repairWorkflowWithAi } from './ai/workflow-generator.js';

const env = loadEnv();
const app = createApp(env);

async function mintAuthHeader(userId: string, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  const token = await new SignJWT({ email: 'p7@example.com' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(key);
  return `Bearer ${token}`;
}

describe('Phase 7: Workflow Doctor, Simulation, Data Mapping, Analytics & Privacy', () => {
  let server: Server;
  let baseUrl = '';
  let ownerId = '';
  let workspaceId = '';
  let workflowId = '';
  let authHeader = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const suffix = Date.now().toString(36);
    const owner = await prisma.user.create({
      data: { email: `p7-owner-${suffix}@example.com`, name: 'P7 Owner' },
    });
    ownerId = owner.id;
    authHeader = await mintAuthHeader(ownerId, env.AUTH_SECRET);

    const ws = await prisma.workspace.create({
      data: {
        name: `P7 Workspace ${suffix}`,
        slug: `p7-ws-${suffix}`,
        members: { create: { userId: ownerId, role: 'OWNER' } },
      },
    });
    workspaceId = ws.id;

    const wfRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({
        name: 'Phase 7 199-Record Bulk Test',
        privacyMode: true,
        graphJson: {
          name: 'Phase 7 199-Record Bulk Test',
          privacyMode: true,
          nodes: [
            { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
            {
              id: 'n2',
              type: 'data_generator',
              category: 'action',
              label: 'Gen 199',
              position: { x: 200, y: 0 },
              config: {
                recordCount: 199,
                batchSize: 100,
                outputKey: 'records',
                fieldsJson: JSON.stringify([{ name: 'Name', type: 'name', prefix: 'Dev', start: 1 }]),
              },
            },
            {
              id: 'n3',
              type: 'assert_data',
              category: 'logic',
              label: 'Assert 199',
              position: { x: 400, y: 0 },
              config: { arrayPath: 'records', expectedCount: 199, requiredFields: 'Name', uniqueField: 'Name', failOnViolation: true },
            },
          ],
          edges: [
            { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
            { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
          ],
        },
      }),
    });
    const wfBody = (await wfRes.json()) as { workflow: { id: string } };
    workflowId = wfBody.workflow.id;
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
    }
    if (ownerId) {
      await prisma.user.delete({ where: { id: ownerId } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('diagnoses unsupported nodes, malformed JSON, invalid sheet ranges, AI truncation, and revision conflicts', () => {
    const brokenGraph = {
      name: 'Broken 199 Records Flow',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: { sampleInputJson: '{bad json' } },
        { id: 'n2', type: 'unknown_magic_node', category: 'action', label: 'Mystery', position: { x: 200, y: 0 }, config: {} },
        { id: 'n3', type: 'google_sheets_append_rows', category: 'action', label: 'Sheets', position: { x: 400, y: 0 }, config: { spreadsheetIdOrUrl: 'sheet-1', range: 'bad range!!!', valuesJson: '{{input}}', dedupeKeyField: '' } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
      ],
    } as unknown as WorkflowGraph;

    const report = diagnoseWorkflow({
      workflowName: 'Broken 199 Records Flow',
      graph: brokenGraph,
      recentRevisionConflicts: 2,
      execution: {
        id: 'exec-broken',
        status: 'FAILED',
        errorMessage: 'Data assertion failed: Expected exactly 199 records, got 1.',
        nodeExecutions: [
          {
            nodeKey: 'n2',
            nodeType: 'ai_text_processor',
            status: 'FAILED',
            durationMs: 1200,
            inputJson: {},
            outputJson: { finishReason: 'MAX_TOKENS' },
            errorJson: { message: 'Failed to parse JSON string.' },
            logsJson: [],
          },
          {
            nodeKey: 'n3',
            nodeType: 'assert_data',
            status: 'FAILED',
            durationMs: 5,
            inputJson: {},
            outputJson: null,
            errorJson: { message: 'Data assertion failed: Expected exactly 199 records, got 1.' },
            logsJson: [],
          },
        ],
      },
    });

    const codes = new Set(report.findings.map((f) => f.code));
    expect(codes.has('UNSUPPORTED_NODE_TYPE')).toBe(true);
    expect(codes.has('INVALID_STATIC_JSON')).toBe(true);
    expect(codes.has('MISSING_CREDENTIAL')).toBe(true);
    expect(codes.has('INVALID_SPREADSHEET_RANGE')).toBe(true);
    expect(codes.has('MISSING_DEDUPE_KEY')).toBe(true);
    expect(codes.has('REVISION_CONFLICT_DETECTED')).toBe(true);
    expect(codes.has('AI_RESPONSE_TRUNCATED')).toBe(true);
    expect(codes.has('JSON_PARSE_FAILURE')).toBe(true);
    expect(codes.has('UNEXPECTED_RECORD_COUNT')).toBe(true);
    expect(report.status).toBe('unhealthy');
    expect(report.healthScore).toBeLessThan(50);
  });

  it('simulates 199-record Google Sheets and messaging workflows safely with zero live external writes', async () => {
    const graph: WorkflowGraph = {
      name: '199-Record Dry Run',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        {
          id: 'n2',
          type: 'data_generator',
          category: 'action',
          label: 'Generate 199',
          position: { x: 200, y: 0 },
          config: {
            recordCount: 199,
            batchSize: 100,
            outputKey: 'records',
            fieldsJson: JSON.stringify([
              { name: 'Name', type: 'name', prefix: 'Developer', start: 1, pad: 3 },
              { name: 'Start Date', type: 'date', startDate: '2025-01-01', stepDays: 1 },
            ]),
          },
        },
        {
          id: 'n3',
          type: 'assert_data',
          category: 'logic',
          label: 'Assert 199',
          position: { x: 400, y: 0 },
          config: { arrayPath: 'records', expectedCount: 199, requiredFields: 'Name, Start Date', uniqueField: 'Name', failOnViolation: true },
        },
        {
          id: 'n4',
          type: 'google_sheets_append_rows',
          category: 'action',
          label: 'Append Sheets',
          position: { x: 600, y: 0 },
          config: { spreadsheetIdOrUrl: 'live-sheet-id', range: 'Bulk_Test!A:B', valuesJson: '{{input}}', dedupeKeyField: 'Name' },
        },
        {
          id: 'n5',
          type: 'google_sheets_get_rows',
          category: 'action',
          label: 'Verify Readback',
          position: { x: 800, y: 0 },
          config: { spreadsheetIdOrUrl: 'live-sheet-id', range: 'Bulk_Test!A1:B300', maxRows: 300, headerRow: true },
        },
        {
          id: 'n6',
          type: 'gmail_send_message',
          category: 'action',
          label: 'Notify Email',
          position: { x: 1000, y: 0 },
          config: { to: 'user@example.com', subject: 'Done', body: 'Verified {{input.count}} rows' },
        },
        {
          id: 'n7',
          type: 'save_result',
          category: 'output',
          label: 'Save Report',
          position: { x: 1200, y: 0 },
          config: { format: 'json', resultName: 'workflow_output', selectedFields: '*' },
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'n3', target: 'n4', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e4', source: 'n4', target: 'n5', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e5', source: 'n5', target: 'n6', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e6', source: 'n6', target: 'n7', sourceHandle: 'out', targetHandle: 'in' },
      ],
    };

    const sim = await simulateWorkflowDag({ graph });
    expect(sim.isSimulation).toBe(true);
    expect(sim.status).toBe('SUCCESS');
    expect(sim.expectedRecordCount).toBe(199);
    expect(sim.recordMetrics).toEqual({
      generated: 199,
      processed: 199,
      wouldWrite: 199,
      mockReadback: 199,
    });
    expect(sim.actualApiCalls).toBe(0);
    expect(sim.estimatedApiCalls).toBe(4);
    expect(sim.validationFailures).toHaveLength(0);
    const sheetsStep = sim.nodeResults.find((r) => r.nodeId === 'n4');
    expect(sheetsStep?.sideEffectPrevented).toBe('google_sheets_write');
    expect((sheetsStep?.output as { wouldWriteRows: number }).wouldWriteRows).toBe(199);
    const readbackStep = sim.nodeResults.find((r) => r.nodeId === 'n5');
    expect(readbackStep?.sideEffectPrevented).toBe('google_sheets_read');
    expect((readbackStep?.output as { count: number; rows: unknown[] }).count).toBe(199);
    expect((readbackStep?.output as { count: number; rows: unknown[] }).rows).toHaveLength(199);
    const emailStep = sim.nodeResults.find((r) => r.nodeId === 'n6');
    expect(emailStep?.sideEffectPrevented).toBe('gmail_email');
  });

  it('extracts nested mappable fields and previews safe expressions without eval', () => {
    const sample = {
      commits: [{ sha: 'abc123', author: { name: 'Octocat' } }],
      count: 1,
    };
    const fields = extractMappableFields(sample);
    expect(fields.some((f) => f.expression === '{{input.commits}}')).toBe(true);
    expect(fields.some((f) => f.expression === '{{input.commits[0].author.name}}')).toBe(true);

    const arrPreview = previewSafeExpression('{{input.commits}}', sample);
    expect(arrPreview.type).toBe('array');
    expect(Array.isArray(arrPreview.resolved)).toBe(true);

    const missingPreview = previewSafeExpression('{{input.nonexistent}}', sample);
    expect(missingPreview.missingPaths).toContain('input.nonexistent');
  });

  it('generates multilingual workflow explanations (en, hi, bn) and cost estimates', () => {
    const graph: WorkflowGraph = {
      name: 'AI Tracker',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        { id: 'n2', type: 'ai_text_processor', category: 'action', label: 'Summarize', position: { x: 200, y: 0 }, config: { prompt: 'Summarize', maxOutputTokens: 512 } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    };

    const en = explainAndEstimateWorkflow(graph, 'en');
    const hi = explainAndEstimateWorkflow(graph, 'hi');
    const bn = explainAndEstimateWorkflow(graph, 'bn');

    expect(en.summary).toContain('AI Tracker');
    expect(hi.summary).toContain('वर्कफ़्लो');
    expect(bn.summary).toContain('ওয়ার্কফ্লোটি');
    expect(en.costEstimate.isEstimate).toBe(true);
    expect(en.costEstimate.estimatedAiTokens.totalTokens).toBeGreaterThan(0);
  });

  it('preserves credentialIds during AI repair and enforces Privacy Mode consent via REST API', async () => {
    const currentGraph: WorkflowGraph = {
      name: 'Repairable Flow',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        { id: 'n2', type: 'google_sheets_append_rows', category: 'action', label: 'Sheets', position: { x: 200, y: 0 }, credentialId: '11111111-1111-4111-8111-111111111111', config: { spreadsheetIdOrUrl: 's1', range: 'A:B', valuesJson: '' } },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    };

    const repaired = await repairWorkflowWithAi(
      { currentGraph, findings: [], apiKey: 'mock' },
      async () => ({
        text: JSON.stringify({
          name: 'Repairable Flow',
          description: 'Fixed',
          detectedLanguage: 'en',
          nodes: [
            { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Start' },
            { id: 'n2', type: 'google_sheets_append_rows', label: 'Sheets', config: { spreadsheetIdOrUrl: 's1', range: 'Sheet1!A:B', valuesJson: '{{input}}' }, explanation: 'Fixed' },
          ],
          edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
          requiredCredentials: [],
          missingParameters: [],
          clarificationQuestions: [],
          warnings: [],
          assumptions: [],
          explanation: 'Fixed valuesJson',
          unsupportedRequests: [],
          changeSummary: ['Set valuesJson to {{input}}'],
        }),
        model: 'gemini-2.5-flash',
        latencyMs: 25,
        usage: null,
      }),
    );

    expect(repaired.graph.nodes.find((n) => n.id === 'n2')?.credentialId).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(repaired.diff.modifiedNodes).toContain('Sheets');

    // Privacy Mode blocks AI repair without explicit consent
    const privacyRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/doctor/repair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: authHeader },
      body: JSON.stringify({ workflowId, allowAiWithPrivacyConsent: false }),
    });
    expect(privacyRes.status).toBe(403);
    const privacyBody = (await privacyRes.json()) as { error: { code: string } };
    expect(privacyBody.error.code).toBe('PRIVACY_MODE_AI_CONSENT_REQUIRED');
  });

  it('serves Doctor, Simulation, Analytics, and Notifications REST endpoints accurately', async () => {
    const simRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflowId}/simulate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: authHeader },
        body: JSON.stringify({ persistSimulation: true }),
      },
    );
    expect(simRes.status).toBe(200);
    const simBody = (await simRes.json()) as {
      simulation: { isSimulation: boolean; expectedRecordCount: number };
      executionId?: string;
    };
    expect(simBody.simulation.isSimulation).toBe(true);
    expect(simBody.simulation.expectedRecordCount).toBe(199);
    expect(simBody.executionId).toBeDefined();

    const analyticsRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/dashboard/analytics`,
      { headers: { Authorization: authHeader } },
    );
    expect(analyticsRes.status).toBe(200);
    const analyticsBody = (await analyticsRes.json()) as {
      analytics: { totals: { simulationExecutions: number; totalExecutions: number } };
    };
    expect(analyticsBody.analytics.totals.simulationExecutions).toBeGreaterThanOrEqual(1);
    expect(analyticsBody.analytics.totals.totalExecutions).toBe(0);

    const notifRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/notifications`,
      { headers: { Authorization: authHeader } },
    );
    expect(notifRes.status).toBe(200);
  });

  it('detects 199 vs 200 assert_data mismatch statically and from simulation without duplicate findings', () => {
    const mismatchGraph: WorkflowGraph = {
      name: '199 vs 200 Mismatch Flow',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        {
          id: 'n2',
          type: 'data_generator',
          category: 'action',
          label: 'Generate 199',
          position: { x: 200, y: 0 },
          config: {
            recordCount: 199,
            batchSize: 100,
            outputKey: 'records',
            fieldsJson: JSON.stringify([{ name: 'Name', type: 'name', prefix: 'Dev', start: 1 }]),
          },
        },
        {
          id: 'n3',
          type: 'assert_data',
          category: 'logic',
          label: 'Assert 200',
          position: { x: 400, y: 0 },
          config: {
            arrayPath: 'records',
            expectedCount: 200,
            minCount: -1,
            requiredFields: 'Name',
            uniqueField: 'Name',
            failOnViolation: true,
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
      ],
    };

    // Static + matching revision simulation -> exactly 1 deduplicated finding on n3
    const report = diagnoseWorkflow({
      workflowName: mismatchGraph.name,
      workflowRevision: 3,
      graph: mismatchGraph,
      simulation: {
        status: 'FAILED',
        workflowRevision: 3,
        nodeResults: [
          {
            nodeId: 'n3',
            nodeType: 'assert_data',
            label: 'Assert 200',
            status: 'FAILED',
            errorMessage: 'Data assertion failed: Expected exactly 200 records, got 199.',
          },
        ],
      },
    });

    expect(report.status).toBe('unhealthy');
    expect(report.healthScore).toBeLessThan(100);
    expect(report.summary.error).toBe(1);
    const n3Findings = report.findings.filter((f) => f.affectedNodeId === 'n3');
    expect(n3Findings).toHaveLength(1);
    expect(n3Findings[0]?.expectedCount).toBe(200);
    expect(n3Findings[0]?.actualCount).toBe(199);
    expect(n3Findings[0]?.recommendedSolution).toContain('200');
    expect(n3Findings[0]?.recommendedSolution).toContain('199');

    // Stale simulation from older revision (rev 1) is ignored when diagnosing rev 2 on a healthy graph
    const healthyGraph: WorkflowGraph = {
      ...mismatchGraph,
      nodes: mismatchGraph.nodes.map((n) =>
        n.id === 'n3' ? { ...n, config: { ...n.config, expectedCount: 199 } } : n,
      ),
    };
    const staleIgnoredReport = diagnoseWorkflow({
      workflowName: healthyGraph.name,
      workflowRevision: 2,
      graph: healthyGraph,
      simulation: {
        status: 'FAILED',
        workflowRevision: 1,
        nodeResults: [
          {
            nodeId: 'n3',
            nodeType: 'assert_data',
            label: 'Assert 200',
            status: 'FAILED',
            errorMessage: 'Data assertion failed: Expected exactly 200 records, got 199.',
          },
        ],
      },
    });
    expect(staleIgnoredReport.status).toBe('healthy');
    expect(staleIgnoredReport.healthScore).toBe(100);
    expect(staleIgnoredReport.findings).toHaveLength(0);
  });

  it('maps plain paths, nested paths, templates, and rejects incompatible target types and unsafe path syntax', () => {
    const sample = {
      records: [{ Name: 'Developer 001', meta: { team: 'Core' } }],
      count: 199,
    };
    const fields = extractMappableFields(sample);
    const recordsField = fields.find((f) => f.path === 'records')!;
    const nameField = fields.find((f) => f.path === 'records[0].Name')!;
    const nestedTeamField = fields.find((f) => f.path === 'records[0].meta.team')!;
    const countField = fields.find((f) => f.path === 'count')!;

    // Plain path field (arrayPath) -> inserts "records", NOT "{{input.records}}"
    expect(resolveMappedValueForField(recordsField, 'arrayPath', 'text')).toEqual({
      ok: true,
      value: 'records',
      mode: 'path',
    });

    // Item-only plain path field (uniqueField / dedupeKeyField) -> strips "records[0]." -> "Name"
    expect(resolveMappedValueForField(nameField, 'uniqueField', 'text')).toEqual({
      ok: true,
      value: 'Name',
      mode: 'path',
    });

    // Template expression field (valuesJson, prompt) -> preserves "{{input.records}}" and nested path
    expect(resolveMappedValueForField(recordsField, 'valuesJson', 'json')).toEqual({
      ok: true,
      value: '{{input.records}}',
      mode: 'template',
    });
    expect(resolveMappedValueForField(nestedTeamField, 'prompt', 'textarea')).toEqual({
      ok: true,
      value: '{{input.records[0].meta.team}}',
      mode: 'template',
    });

    // Incompatible target types (number, boolean, non-array into arrayPath) are rejected
    expect(resolveMappedValueForField(recordsField, 'expectedCount', 'number').ok).toBe(false);
    expect(resolveMappedValueForField(recordsField, 'failOnViolation', 'boolean').ok).toBe(false);
    expect(resolveMappedValueForField(countField, 'arrayPath', 'text').ok).toBe(false);

    // Live preview mirrors executor behavior: rejects {{...}} in plain path mode
    const badPathPreview = previewSafeExpression('{{input.records}}', sample, 'path');
    expect(badPathPreview.error).toMatch(/Unsafe or invalid path syntax/i);
    const goodPathPreview = previewSafeExpression('records', sample, 'path');
    expect(goodPathPreview.error).toBeUndefined();
    expect(goodPathPreview.type).toBe('array');

    // Static validation & Workflow Doctor catch {{input.records}} in arrayPath
    const badGraph: WorkflowGraph = {
      name: 'Unsafe Path Graph',
      nodes: [
        { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', position: { x: 0, y: 0 }, config: {} },
        {
          id: 'n2',
          type: 'assert_data',
          category: 'logic',
          label: 'Assert',
          position: { x: 200, y: 0 },
          config: { arrayPath: '{{input.records}}', expectedCount: -1 },
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    };
    const staticRes = validateWorkflowGraph(badGraph.nodes, badGraph.edges);
    expect(staticRes.valid).toBe(false);
    expect(staticRes.issues.some((i) => i.code === 'INCOMPATIBLE_PATH_SYNTAX')).toBe(true);

    const docReport = diagnoseWorkflow({ graph: badGraph });
    expect(docReport.findings.some((f) => f.code === 'INCOMPATIBLE_PATH_SYNTAX')).toBe(true);
    expect(docReport.status).toBe('unhealthy');
  });
});

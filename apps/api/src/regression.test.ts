import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { prisma } from '@flowforge/database';
import { getNodeDefinition, OFFICIAL_TEMPLATE_SPECS, validateWorkflowGraph, type WorkflowNode, type WorkflowEdge } from '@flowforge/shared';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { generateWorkflowWithAi, validatePromptClarity, type GeminiCaller } from './ai/workflow-generator.js';
import {
  callGeminiWithRetryAndFallback,
  isTextCapableGeminiModel,
  listAvailableGeminiModels,
} from './ai/gemini-client.js';
import { selfHealWorkflow } from './services/self-healer.js';
import { diagnoseWorkflow } from './services/workflow-doctor.js';
import { auditActiveWorkflows, clearWorkflowAuditCooldownForTest } from './services/workflow-audit.js';
import { consumeDefaultAiQuota, getDailyAiUsage, refundDefaultAiQuota } from './services/default-ai-quota.js';
import { simulateWorkflowDag } from './engine/simulator.js';
import { executeGithubNode } from './integrations/providers/github.js';
import { executeGmailNode } from './integrations/providers/gmail.js';
import { executeGoogleSheetsNode } from './integrations/providers/google-sheets.js';
import { getNodeExecutor } from './engine/executors.js';
import type { NodeExecutionContext } from './engine/types.js';

const env = loadEnv();

describe('Regression Suite: Real Testing Bugs & Both End-to-End Workflows', () => {
  let server: Server;
  let baseUrl = '';
  let ownerToken = '';
  let editorToken = '';
  let workspaceId = '';
  let ownerId = '';
  let editorId = '';

  beforeAll(async () => {
    const app = createApp(env);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await prisma.user.create({
      data: {
        email: `reg-owner-${Date.now()}@flowforge.local`,
        name: 'Regression Owner',
        passwordHash: 'hashed',
      },
    });
    ownerId = owner.id;

    const editor = await prisma.user.create({
      data: {
        email: `reg-editor-${Date.now()}@flowforge.local`,
        name: 'Regression Editor',
        passwordHash: 'hashed',
      },
    });
    editorId = editor.id;

    const ws = await prisma.workspace.create({
      data: {
        name: 'Regression Workspace',
        slug: `reg-ws-${Date.now()}`,
        members: {
          create: [
            { userId: ownerId, role: 'OWNER' },
            { userId: editorId, role: 'EDITOR' },
          ],
        },
      },
    });
    workspaceId = ws.id;

    ownerToken = await new SignJWT({ sub: ownerId, email: owner.email, name: owner.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(env.AUTH_SECRET));

    editorToken = await new SignJWT({ sub: editorId, email: editor.email, name: editor.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(env.AUTH_SECRET));
  });

  afterAll(async () => {
    if (workspaceId) {
      await prisma.workspace.delete({ where: { id: workspaceId } }).catch(() => {});
    }
    if (ownerId) {
      await prisma.user.delete({ where: { id: ownerId } }).catch(() => {});
    }
    if (editorId) {
      await prisma.user.delete({ where: { id: editorId } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('strips generator placeholders, auto-fills workspace defaults, and asks for remaining missing params', async () => {
    const placeholderCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'Morning Internships Digest',
        description: 'Fetch internships, draft Gmail, and save to Sheets',
        detectedLanguage: 'en',
        explanation: 'Fetches internships and writes Gmail draft + Sheet.',
        nodes: [
          {
            id: 'n1',
            type: 'manual_trigger',
            label: 'Trigger',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
            explanation: 'Trigger',
          },
          {
            id: 'n2',
            type: 'http_request',
            label: 'Fetch Internships',
            position: { x: 200, y: 0 },
            config: { method: 'GET', url: 'https://api.example.com/internships' },
            explanation: 'Fetch internships',
          },
          {
            id: 'n3',
            type: 'gmail_create_draft',
            label: 'Create Gmail Draft',
            position: { x: 400, y: 0 },
            config: { to: 'user@example.com', subject: '', body: '{{input}}' },
            explanation: 'Draft email',
          },
          {
            id: 'n4',
            type: 'google_sheets_append_rows',
            label: 'Append Sheet',
            position: { x: 600, y: 0 },
            config: {
              spreadsheetIdOrUrl: 'YOUR_SPREADSHEET_ID',
              range: 'Sheet2!A:C',
              valuesJson: '{{input}}',
            },
            explanation: 'Append rows',
          },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e3', source: 'n3', target: 'n4', sourceHandle: 'out', targetHandle: 'in' },
        ],
        requiredCredentials: [],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        unsupportedRequests: [],
      }),
      model: 'gemini-2.5-flash',
      latencyMs: 20,
      usage: null,
    });

    const proposal = await generateWorkflowWithAi(
      {
        prompt: 'Fetch internships and create a Gmail draft and save to Google Sheets',
        apiKey: 'k',
        workspaceDefaults: {
          connectedCredentials: [
            { id: '11111111-1111-4111-8111-111111111111', provider: 'gmail', accountEmail: 'tester@flowforge.local' },
            { id: '22222222-2222-4111-8111-222222222222', provider: 'google_sheets', accountEmail: 'tester@flowforge.local' },
          ],
        },
      },
      placeholderCaller,
    );

    const n2 = proposal.graph.nodes.find((n) => n.id === 'n2')!;
    const n3 = proposal.graph.nodes.find((n) => n.id === 'n3')!;
    const n4 = proposal.graph.nodes.find((n) => n.id === 'n4')!;

    expect(n2.config.url).toBe('');
    expect(n3.credentialId).toBe('11111111-1111-4111-8111-111111111111');
    expect(n3.config.to).toBe('tester@flowforge.local');
    expect(n3.config.subject).toBe('Morning Internships Digest');
    expect(n4.credentialId).toBe('22222222-2222-4111-8111-222222222222');
    expect(n4.config.spreadsheetIdOrUrl).toBe('');
    expect(proposal.missingParameters.some((m) => m.nodeId === 'n2' && m.field === 'url')).toBe(true);
    expect(proposal.missingParameters.some((m) => m.nodeId === 'n4' && m.field === 'spreadsheetIdOrUrl')).toBe(true);
    expect(proposal.clarificationQuestions.length).toBeGreaterThanOrEqual(2);
  });

  it('catches missing credentials, missing to/subject, missing spreadsheet ID, and unresolvable {{n4.spreadsheetId}} at validation time, and auto-repairs expressions', () => {
    const nodes: WorkflowNode[] = [
      {
        id: 'n1',
        type: 'manual_trigger',
        category: 'trigger',
        label: 'Start',
        position: { x: 0, y: 0 },
        config: { sampleInputJson: '{}' },
      },
      {
        id: 'n4',
        type: 'google_sheets_create_spreadsheet',
        category: 'action',
        label: 'Create Sheet',
        position: { x: 200, y: 0 },
        config: { title: 'Test', sheetTitle: 'Sheet1' },
      },
      {
        id: 'n5',
        type: 'google_sheets_append_rows',
        category: 'action',
        label: 'Append Rows',
        position: { x: 400, y: 0 },
        config: {
          spreadsheetIdOrUrl: '{{n4.spreadsheetId}}',
          range: 'GitHub Issues!A:D',
          valuesJson: '{{input}}',
        },
      },
      {
        id: 'n6',
        type: 'gmail_create_draft',
        category: 'action',
        label: 'Draft Email',
        position: { x: 600, y: 0 },
        config: { to: '', subject: '', body: 'Hello' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 'n1', target: 'n4', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'n4', target: 'n5', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e3', source: 'n5', target: 'n6', sourceHandle: 'out', targetHandle: 'in' },
    ];

    const res = validateWorkflowGraph(nodes, edges);
    const codes = new Set(res.issues.map((i) => i.code));
    expect(codes.has('MISSING_CREDENTIAL')).toBe(true);
    expect(codes.has('MISSING_REQUIRED_CONFIG')).toBe(true);
    expect(codes.has('UNRESOLVABLE_EXPRESSION')).toBe(true);
    expect(codes.has('UNQUOTED_SHEET_RANGE')).toBe(true);

    const healed = selfHealWorkflow({ name: 'Test', nodes, edges });
    const healedN5 = healed.graph.nodes.find((n) => n.id === 'n5')!;
    expect(healedN5.config.spreadsheetIdOrUrl).toBe('{{nodes.n4.spreadsheetId}}');
    expect(healedN5.config.range).toBe("'GitHub Issues'!A:D");
  });

  it('retries Gemini 503 transient errors up to 3 times and falls back to another available model', async () => {
    const calls: string[] = [];
    const mockAi = {
      models: {
        get: async ({ model }: { model: string }) => ({ name: `models/${model}` }),
        generateContent: async ({ model }: { model: string }) => {
          calls.push(model);
          if (model === 'gemini-primary-503') {
            throw new Error('503 Service Unavailable: model experiencing high demand');
          }
          return {
            text: '{"ok":true}',
            candidates: [{ finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          };
        },
        list: async function* () {
          yield { name: 'models/gemini-2.5-flash', supportedActions: ['generateContent'] };
          yield { name: 'models/text-embedding-004', supportedActions: ['embedContent'] };
          yield { name: 'models/gemini-2.5-flash-lite', supportedActions: ['generateContent'] };
        },
      },
    };

    const result = await callGeminiWithRetryAndFallback({
      apiKey: 'test-key',
      model: 'gemini-primary-503',
      contents: 'Hello',
      fallbackModels: ['gemini-2.5-flash'],
      baseBackoffMs: 1,
      customAi: mockAi as never,
    });

    // 1 initial + 3 retries on primary (4 total), then 1 success on fallback
    expect(calls.filter((m) => m === 'gemini-primary-503')).toHaveLength(4);
    expect(calls[calls.length - 1]).toBe('gemini-2.5-flash');
    expect(result.model).toBe('gemini-2.5-flash');
    expect(result.text).toBe('{"ok":true}');

    const listed = await listAvailableGeminiModels('list-test-key', mockAi as never);
    expect(listed).toEqual(['gemini-2.5-flash', 'gemini-2.5-flash-lite']);
  });

  it('allows same-user autosaves without 409 conflict while rejecting real multi-user conflicts', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Autosave Conflict Test' }),
    });
    const { workflow } = (await createRes.json()) as { workflow: { id: string; revision: number } };

    const draftBody = (rev: number, autosave = true) => ({
      revision: rev,
      autosave,
      draftGraphJson: {
        name: 'Autosave Conflict Test',
        nodes: [
          {
            id: 'n1',
            type: 'manual_trigger',
            category: 'trigger',
            label: 'Start',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
          },
        ],
        edges: [],
      },
    });

    // Owner saves revision 1 -> becomes revision 2
    const save1 = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflow.id}/draft`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(draftBody(1, true)),
    });
    expect(save1.status).toBe(200);

    // Same user (owner) sends autosave still holding stale revision 1 -> allowed (last-write-wins -> rev 3)
    const sameUserStale = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflow.id}/draft`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${ownerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(draftBody(1, true)),
      },
    );
    expect(sameUserStale.status).toBe(200);
    const sameUserJson = (await sameUserStale.json()) as { workflow: { revision: number } };
    expect(sameUserJson.workflow.revision).toBe(3);

    // Different user (editor) sends autosave holding stale revision 1 -> 409 multiUserConflict
    const otherUserStale = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflow.id}/draft`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${editorToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(draftBody(1, true)),
      },
    );
    expect(otherUserStale.status).toBe(409);
    const conflictJson = (await otherUserStale.json()) as {
      error: { details?: { multiUserConflict?: boolean } };
    };
    expect(conflictJson.error.details?.multiUserConflict).toBe(true);
  });

  it('runs both regression workflows end-to-end (internship fetch -> AI/JSON -> Gmail draft -> Sheets, and GitHub issues -> Sheets)', async () => {
    const ctx: NodeExecutionContext = {
      executionId: 'exec-e2e-reg',
      workflowId: 'wf-e2e-reg',
      workspaceId,
      triggerType: 'manual',
      nodeId: 'n1',
      nodeOutputs: {},
    };

    // Workflow 1: Internship fetch -> JSON -> Gmail draft -> Google Sheets (with automatic object unwrapping)
    const jsonParserExec = getNodeExecutor('json_parser')!;
    const parsedInternships = await jsonParserExec({
      node: {
        id: 'n_parse',
        type: 'json_parser',
        category: 'logic',
        label: 'Parse Internships',
        position: { x: 0, y: 0 },
        config: { inputField: 'text', onInvalidJson: 'fail' },
      },
      input: {
        text: '```json\n[{"Title":"ML Intern","Company":"FlowForge","Apply Link":"https://flowforge.ai/jobs/1"}]\n```',
      },
      context: ctx,
    });

    let gmailDraftBody: Record<string, unknown> = {};
    const gmailRes = await executeGmailNode(
      'gmail_create_draft',
      {
        to: 'student@flowforge.ai',
        subject: 'Morning Internships',
        body: '<p>1 internship found</p>',
      },
      { trigger: {}, input: parsedInternships.output, nodes: {} },
      ctx,
      'ya29.gmail-token',
      (async (_url, init) => {
        gmailDraftBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 'draft-99', message: { id: 'msg-99' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch,
    );
    expect((gmailRes.output as { draftId: string }).draftId).toBe('draft-99');
    expect(gmailDraftBody).toHaveProperty('message');

    // Workflow 2: Direct github_list_issues -> google_sheets_append_rows (automatic { issues: [...] } unwrapping + tab creation + formatting)
    const ghRes = await executeGithubNode(
      'github_list_issues',
      { owner: 'octocat', repo: 'sample-repo', state: 'open' },
      { trigger: {}, input: {}, nodes: {} },
      ctx,
      'ghp_test',
      (async () =>
        new Response(
          JSON.stringify([
            {
              id: 501,
              number: 12,
              title: 'Auto-unwrap issues array',
              state: 'open',
              user: { login: 'octocat' },
              created_at: '2026-12-29T12:00:00Z',
              html_url: 'https://github.com/octocat/sample-repo/issues/12',
              labels: [],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    );

    let tabCreated = false;
    let writtenRows: unknown[][] = [];
    const sheetsMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':batchUpdate') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { requests: Array<Record<string, unknown>> };
        if (body.requests.some((r) => 'addSheet' in r)) {
          tabCreated = true;
          return new Response(
            JSON.stringify({ replies: [{ addSheet: { properties: { sheetId: 777, title: 'GitHub Issues' } } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ replies: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':append') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        writtenRows = body.values;
        return new Response(
          JSON.stringify({ updates: { updatedRange: "'GitHub Issues'!A1:D2", updatedRows: body.values.length } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ values: writtenRows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const shRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'sheet-reg-1',
        range: 'GitHub Issues!A:D',
        valuesJson: '{{input}}',
        columnOrder: 'title, state, created_at, html_url',
        dedupeKeyField: 'html_url',
      },
      { trigger: {}, input: ghRes.output, nodes: { n2: ghRes.output } },
      ctx,
      'ya29.sheets-token',
      sheetsMock,
    );

    expect(tabCreated).toBe(true);
    expect((shRes.output as { formattingApplied: boolean }).formattingApplied).toBe(true);
    expect(writtenRows[0]).toEqual(['title', 'state', 'created_at', 'html_url']);
    expect(writtenRows[1]).toEqual([
      'Auto-unwrap issues array',
      'open',
      '2026-12-29T12:00:00Z',
      'https://github.com/octocat/sample-repo/issues/12',
    ]);
  });

  it('returns OAuth-only sign-in guidance, supports forgot/reset password, and sets user timezone + Doctor validation parity', async () => {
    const email = `oauth-only-${Date.now()}@flowforge.local`;
    const oauthUser = await prisma.user.create({
      data: {
        email,
        name: 'OAuth Only User',
        passwordHash: null,
        accounts: {
          create: {
            type: 'oauth',
            provider: 'google',
            providerAccountId: `google-${Date.now()}`,
          },
        },
      },
    });

    try {
      const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'SomePassword123!' }),
      });
      expect(loginRes.status).toBe(401);
      const loginBody = (await loginRes.json()) as { error?: { code?: string; message?: string } };
      expect(loginBody.error?.code).toBe('OAUTH_ACCOUNT_ONLY');
      expect(loginBody.error?.message).toContain('Google sign-in');

      // Forgot password -> devResetUrl -> Reset password -> login succeeds
      const forgotRes = await fetch(`${baseUrl}/api/v1/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      expect(forgotRes.status).toBe(200);
      const forgotBody = (await forgotRes.json()) as { devResetUrl?: string };
      expect(forgotBody.devResetUrl).toBeTruthy();

      const resetUrl = new URL(forgotBody.devResetUrl!);
      const token = resetUrl.searchParams.get('token')!;
      const resetRes = await fetch(`${baseUrl}/api/v1/auth/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, token, password: 'NewStrongPass123!' }),
      });
      expect(resetRes.status).toBe(200);

      const newLoginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: 'NewStrongPass123!' }),
      });
      expect(newLoginRes.status).toBe(200);
    } finally {
      await prisma.user.delete({ where: { id: oauthUser.id } }).catch(() => {});
    }

    // Doctor must include all validation issues (warnings + errors) so Doctor count matches Validation
    const graphWithWarnings = {
      name: 'Doctor Parity Check',
      privacyMode: false,
      nodes: [
        {
          id: 'n1',
          type: 'http_request',
          category: 'action' as const,
          label: 'Fetch API',
          position: { x: 0, y: 0 },
          config: { method: 'GET', url: 'https://jsonplaceholder.typicode.com/todos' },
        },
        {
          id: 'n2',
          type: 'google_sheets_append_rows',
          category: 'output' as const,
          label: 'Append Sheet',
          position: { x: 300, y: 0 },
          config: { spreadsheetIdOrUrl: '', range: 'Sheet1!A:B', valuesJson: '{{input}}' },
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    };
    const val = validateWorkflowGraph(graphWithWarnings.nodes, graphWithWarnings.edges);
    const diag = diagnoseWorkflow({ graph: graphWithWarnings });
    expect(val.issues.length).toBeGreaterThanOrEqual(3);
    expect(diag.findings.length).toBeGreaterThanOrEqual(val.issues.length);

    // Default Gemini model stays gemini-3.5-flash-lite and schedule_trigger uses user's timezone
    expect((getNodeDefinition('ai_text_processor')?.defaultConfig as { model?: string })?.model).toBe(
      'gemini-3.5-flash-lite',
    );
    const tzCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'Morning Run',
        description: 'Run every morning',
        detectedLanguage: 'en',
        explanation: 'Runs every morning.',
        nodes: [
          {
            id: 'n1',
            type: 'schedule_trigger',
            label: 'Every Morning',
            config: { cron: '0 8 * * *', timezone: 'UTC' },
            explanation: 'Schedule',
          },
          {
            id: 'n2',
            type: 'console_output',
            label: 'Log',
            config: { messageTemplate: 'Hello', level: 'info' },
            explanation: 'Log',
          },
        ],
        edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
        requiredCredentials: [],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        unsupportedRequests: [],
        changeSummary: [],
      }),
      model: 'gemini-3.5-flash-lite',
      latencyMs: 50,
      usage: null,
    });
    const tzProposal = await generateWorkflowWithAi(
      {
        prompt: 'Every morning at 8am, log a greeting',
        apiKey: 'test-key',
        workspaceDefaults: { userTimezone: 'Asia/Kolkata' },
      },
      tzCaller,
    );
    expect((tzProposal.graph.nodes[0]?.config as { timezone?: string })?.timezone).toBe(
      'Asia/Kolkata',
    );
  });

  it('returns accurate dashboard stats, recent workflows, populated templates, and schema-complete migrations', async () => {
    const createWfRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Dashboard Telemetry Workflow',
        description: 'Ensures dashboard matches persisted workflows and executions',
      }),
    });
    expect(createWfRes.status).toBe(201);
    const { workflow } = (await createWfRes.json()) as {
      workflow: { id: string; currentVersionId: string };
    };

    const execRecord = await prisma.execution.create({
      data: {
        workspaceId,
        workflowId: workflow.id,
        workflowVersionId: workflow.currentVersionId,
        triggeredById: ownerId,
        status: 'SUCCESS',
        isSimulation: false,
        durationMs: 125,
      },
    });

    try {
      const dashRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/dashboard`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(dashRes.status).toBe(200);
      const dashBody = (await dashRes.json()) as {
        stats: {
          totalWorkflows: number;
          totalExecutions: number;
          completedExecutions: number;
          successRate: number | null;
        };
        recentWorkflows: Array<{ id: string; name: string }>;
        recentExecutions: Array<{ id: string; status: string }>;
        quickTemplates: Array<{ id: string; slug: string; title: string }>;
      };

      expect(dashBody.stats.totalWorkflows).toBeGreaterThanOrEqual(1);
      expect(dashBody.stats.totalExecutions).toBeGreaterThanOrEqual(1);
      expect(dashBody.stats.completedExecutions).toBeGreaterThanOrEqual(1);
      expect(dashBody.stats.successRate).toBe(100);
      expect(dashBody.recentWorkflows.some((w) => w.id === workflow.id)).toBe(true);
      expect(dashBody.recentExecutions.some((e) => e.id === execRecord.id)).toBe(true);
      expect(dashBody.quickTemplates.length).toBeGreaterThanOrEqual(1);

      const tplRes = await fetch(`${baseUrl}/api/v1/templates`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(tplRes.status).toBe(200);
      const tplBody = (await tplRes.json()) as {
        templates: Array<{ id: string; slug: string; title: string }>;
      };
      expect(tplBody.templates).toHaveLength(OFFICIAL_TEMPLATE_SPECS.length);
      for (const expectedTpl of OFFICIAL_TEMPLATE_SPECS) {
        expect(tplBody.templates).toContainEqual(
          expect.objectContaining({ slug: expectedTpl.slug, title: expectedTpl.title }),
        );
      }

      // Repeated GET must be idempotent with zero duplicate rows
      const tplResRepeat = await fetch(`${baseUrl}/api/v1/templates`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      expect(tplResRepeat.status).toBe(200);
      const tplRepeatBody = (await tplResRepeat.json()) as {
        templates: Array<{ id: string; slug: string; title: string }>;
      };
      expect(tplRepeatBody.templates).toHaveLength(OFFICIAL_TEMPLATE_SPECS.length);
      expect(new Set(tplRepeatBody.templates.map((t) => t.slug)).size).toBe(
        OFFICIAL_TEMPLATE_SPECS.length,
      );

      // /health warm-up endpoint responds cleanly
      const healthRes = await fetch(`${baseUrl}/health`);
      expect(healthRes.status).toBe(200);

      const targetTpl = tplBody.templates[0]!;
      const useRes = await fetch(
        `${baseUrl}/api/v1/templates/workspaces/${workspaceId}/use/${targetTpl.id}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${ownerToken}` },
        },
      );
      expect(useRes.status).toBe(201);
      const createdFromTpl = (await useRes.json()) as { workflow: { id: string } };

      const dashAfterRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/dashboard`, {
        headers: { Authorization: `Bearer ${ownerToken}` },
      });
      const dashAfterBody = (await dashAfterRes.json()) as {
        recentWorkflows: Array<{ id: string }>;
      };
      expect(dashAfterBody.recentWorkflows.some((w) => w.id === createdFromTpl.workflow.id)).toBe(
        true,
      );
      await prisma.workflow.delete({ where: { id: createdFromTpl.workflow.id } }).catch(() => {});
    } finally {
      await prisma.execution.delete({ where: { id: execRecord.id } }).catch(() => {});
      await prisma.workflow.delete({ where: { id: workflow.id } }).catch(() => {});
    }
  });

  it('P0/P1: blocks invalid Activate, restores DRAFT on Deactivate, audits active UTC schedules, and resolves duplicate names', async () => {
    const ownerRecord = await prisma.user.findUniqueOrThrow({ where: { id: ownerId } });
    await prisma.user.update({ where: { id: ownerId }, data: { timezone: 'Asia/Calcutta' } });

    const invalidWfRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'QA Blocked Activation Flow',
        graphJson: {
          name: 'QA Blocked Activation Flow',
          nodes: [
            {
              id: 't1',
              type: 'schedule_trigger',
              category: 'trigger',
              label: 'Daily Trigger',
              position: { x: 0, y: 0 },
              config: { cron: '0 8 * * *', timezone: 'Asia/Calcutta' },
            },
            {
              id: 's1',
              type: 'google_sheets_append_rows',
              category: 'output',
              label: 'Sheets Append',
              position: { x: 240, y: 0 },
              config: { spreadsheetIdOrUrl: '', range: 'Sheet1!A:B', valuesJson: '{{input}}' },
            },
          ],
          edges: [{ id: 'e1', source: 't1', target: 's1' }],
        },
      }),
    });
    expect(invalidWfRes.status).toBe(201);
    const invalidWf = (await invalidWfRes.json()) as { workflow: { id: string; name: string } };

    // Duplicate name auto-suffixes cleanly
    const dupNameRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'QA Blocked Activation Flow' }),
    });
    expect(dupNameRes.status).toBe(201);
    const dupNameWf = (await dupNameRes.json()) as { workflow: { id: string; name: string } };
    expect(dupNameWf.workflow.name).toBe('QA Blocked Activation Flow (2)');

    // Activate must be blocked on server for missing spreadsheet ID & missing credentials
    const blockedActivate = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${invalidWf.workflow.id}/activate`,
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(blockedActivate.status).toBe(400);
    const blockedBody = (await blockedActivate.json()) as {
      error?: { code?: string; details?: { blockers?: Array<{ code: string }> } };
    };
    expect(blockedBody.error?.code).toBe('WORKFLOW_NOT_READY');
    expect(blockedBody.error?.details?.blockers?.some((b) => b.code === 'MISSING_SPREADSHEET_ID')).toBe(
      true,
    );

    // Valid workflow activates cleanly and deactivates back to DRAFT (never INACTIVE)
    const validWfRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'QA Valid Active Flow',
        graphJson: {
          name: 'QA Valid Active Flow',
          nodes: [
            {
              id: 't1',
              type: 'schedule_trigger',
              category: 'trigger',
              label: 'Daily Schedule',
              position: { x: 0, y: 0 },
              config: { cron: '0 8 * * *', timezone: 'Asia/Calcutta' },
            },
            {
              id: 'o1',
              type: 'console_output',
              category: 'output',
              label: 'Console Log',
              position: { x: 240, y: 0 },
              config: { prefix: 'ok' },
            },
          ],
          edges: [{ id: 'e1', source: 't1', target: 'o1' }],
        },
      }),
    });
    expect(validWfRes.status).toBe(201);
    const validWf = (await validWfRes.json()) as { workflow: { id: string } };

    const actRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${validWf.workflow.id}/activate`,
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(actRes.status).toBe(200);
    const actBody = (await actRes.json()) as {
      workflow: { status: string; draftGraphJson?: { nodes?: Array<{ config: { timezone?: string } }> } };
    };
    expect(actBody.workflow.status).toBe('ACTIVE');
    expect(actBody.workflow.draftGraphJson?.nodes?.[0]?.config?.timezone).toBe('Asia/Kolkata');

    const deactRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${validWf.workflow.id}/deactivate`,
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(deactRes.status).toBe(200);
    const deactBody = (await deactRes.json()) as { workflow: { status: string } };
    expect(deactBody.workflow.status).toBe('DRAFT');

    // Audit migrates silent UTC active schedule + pauses already-ACTIVE invalid workflow & sends alerts
    await prisma.workflow.update({
      where: { id: invalidWf.workflow.id },
      data: {
        status: 'ACTIVE',
        draftGraphJson: {
          name: invalidWf.workflow.name,
          nodes: [
            {
              id: 't1',
              type: 'schedule_trigger',
              category: 'trigger',
              label: 'UTC Trigger',
              position: { x: 0, y: 0 },
              config: { cron: '0 8 * * *', timezone: 'UTC' },
            },
            {
              id: 's1',
              type: 'google_sheets_append_rows',
              category: 'output',
              label: 'Sheets Append',
              position: { x: 240, y: 0 },
              config: { spreadsheetIdOrUrl: '', range: 'Sheet1!A:B', valuesJson: '{{input}}' },
            },
          ],
          edges: [{ id: 'e1', source: 't1', target: 's1' }],
        },
      },
    });
    clearWorkflowAuditCooldownForTest();
    const auditRes = await auditActiveWorkflows({ workspaceId, force: true });
    expect(auditRes.migratedScheduleWorkflowIds).toContain(invalidWf.workflow.id);
    expect(auditRes.pausedWorkflowIds).toContain(invalidWf.workflow.id);

    const dashAlertsRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/dashboard`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    const dashAlertsBody = (await dashAlertsRes.json()) as {
      alerts: Array<{ type: string; workflowId: string | null }>;
    };
    expect(dashAlertsBody.alerts.some((a) => a.type === 'WORKFLOW_PAUSED_INVALID')).toBe(true);
    expect(dashAlertsBody.alerts.some((a) => a.type === 'SCHEDULE_TIMEZONE_MIGRATED')).toBe(true);

    await prisma.user.update({ where: { id: ownerId }, data: { timezone: ownerRecord.timezone } });
    await prisma.workflow.deleteMany({
      where: { id: { in: [invalidWf.workflow.id, dupNameWf.workflow.id, validWf.workflow.id] } },
    });
  });

  it('P0/P1: deduplicates Doctor findings, validates Bengali/Internships AI generation, filters text-only models, and refunds quota on failure', async () => {
    const diag = diagnoseWorkflow({
      workflowName: 'Doctor Dedupe Check',
      credentials: [],
      graph: {
        name: 'Doctor Dedupe Check',
        nodes: [
          {
            id: 't1',
            type: 'manual_trigger',
            category: 'trigger',
            label: 'Trigger',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
          },
          {
            id: 's1',
            type: 'google_sheets_append_rows',
            category: 'output',
            label: 'Append',
            position: { x: 240, y: 0 },
            config: { spreadsheetIdOrUrl: '', range: 'Sheet1!A:B', valuesJson: '{{input}}' },
          },
        ],
        edges: [{ id: 'e1', source: 't1', target: 's1' }],
      },
    });
    const credFindings = diag.findings.filter((f) => f.category === 'credentials');
    expect(credFindings).toHaveLength(1);
    const sheetMissing = diag.findings.find((f) => f.code === 'MISSING_SPREADSHEET_ID');
    expect(sheetMissing?.recommendedSolution).toContain('Spreadsheet');

    // Nonsense rejected cleanly; Bengali accepted cleanly
    expect(() => validatePromptClarity('asdfghjkl', true)).toThrow();
    expect(() => validatePromptClarity('123456', true)).toThrow();
    expect(() =>
      validatePromptClarity('প্রতিদিন সকালে GitHub issues এনে Google Sheet এ রাখো', true),
    ).not.toThrow();

    // Bengali prompt creates draft with empty placeholder owner/repo & clarification question
    const bengaliCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'দৈনিক গিটহাব ইস্যু সিঙ্ক',
        description: 'গিটহাব থেকে ইস্যু এনে গুগল শিটে সংরক্ষণ করে',
        detectedLanguage: 'bn',
        explanation: 'প্রতিদিন সকালে গিটহাব ইস্যু এনে গুগল শিটে যোগ করবে।',
        nodes: [
          {
            id: 'n1',
            type: 'schedule_trigger',
            label: 'প্রতিদিন সকাল ৮টা',
            explanation: 'প্রতিদিন সকালে চলবে',
            config: { cron: '0 8 * * *', timezone: 'UTC' },
          },
          {
            id: 'n2',
            type: 'github_list_issues',
            label: 'GitHub ইস্যু আনুন',
            explanation: 'খোলা ইস্যু আনবে',
            config: { owner: 'octocat', repo: 'hello-world', state: 'open' },
          },
          {
            id: 'n3',
            type: 'google_sheets_append_rows',
            label: 'Google Sheet-এ যোগ করুন',
            explanation: 'শিটে সারি যোগ করবে',
            config: {
              spreadsheetIdOrUrl: '',
              range: "'GitHub Issues'!A:D",
              valuesJson: '{{input}}',
            },
          },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
        ],
        requiredCredentials: [],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        unsupportedRequests: [],
        changeSummary: [],
      }),
      model: 'gemini-3.5-flash-lite',
      latencyMs: 55,
      usage: { totalTokenCount: 250 },
      finishReason: 'STOP',
    });

    const bnRes = await generateWorkflowWithAi(
      {
        prompt: 'প্রতিদিন সকালে GitHub issues এনে Google Sheet এ রাখো',
        apiKey: 'mock-key',
        workspaceDefaults: { userTimezone: 'Asia/Calcutta' },
      },
      bengaliCaller,
    );
    expect(bnRes.graph.nodes[0]?.config.timezone).toBe('Asia/Kolkata');
    expect(bnRes.graph.nodes[1]?.config.owner).toBe('');
    expect(bnRes.graph.nodes[2]?.config.spreadsheetIdOrUrl).toBe('');
    expect(bnRes.clarificationQuestions.length).toBeGreaterThanOrEqual(2);

    // Internships prompt using OpenIntern endpoint succeeds with zero example.com URLs
    const internshipsCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'Morning Internships to Google Sheets',
        description: 'Fetches open internships and writes Title, Company, and Apply Link.',
        detectedLanguage: 'en',
        explanation: 'Fetches internship jobs daily and appends them to Internships tab.',
        nodes: [
          {
            id: 'n1',
            type: 'schedule_trigger',
            label: 'Every Morning',
            explanation: 'Runs daily at 08:00 local time',
            config: { cron: '0 8 * * *', timezone: 'Asia/Kolkata' },
          },
          {
            id: 'n2',
            type: 'http_request',
            label: 'Fetch OpenIntern Jobs',
            explanation: 'Calls OpenIntern public API',
            config: { method: 'GET', url: 'https://openintern.dev/api/v1/jobs' },
          },
          {
            id: 'n3',
            type: 'google_sheets_append_rows',
            label: 'Save to Internships Tab',
            explanation: 'Writes title, company, and apply link',
            config: {
              spreadsheetIdOrUrl: '',
              range: 'Internships!A:C',
              columnOrderJson: '["title","company.name","postings.0.apply_url"]',
              valuesJson: '{{input.jobs}}',
            },
          },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2' },
          { id: 'e2', source: 'n2', target: 'n3' },
        ],
        requiredCredentials: [],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        unsupportedRequests: [],
        changeSummary: [],
      }),
      model: 'gemini-3.5-flash-lite',
      latencyMs: 60,
      usage: { totalTokenCount: 280 },
      finishReason: 'STOP',
    });

    const internRes = await generateWorkflowWithAi(
      {
        prompt:
          'Every morning, fetch internships and save title, company and apply link to a Google Sheet tab named Internships.',
        apiKey: 'mock-key',
      },
      internshipsCaller,
    );
    expect((internRes.graph.nodes[1]?.config as Record<string, unknown>).url).toBe(
      'https://openintern.dev/api/v1/jobs',
    );
    expect(JSON.stringify(internRes.graph)).not.toContain('example.com');

    // Text-only Gemini model filter excludes image/tts/live/robotics models
    expect(isTextCapableGeminiModel('gemini-3.5-flash-lite')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.5-flash')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.5-flash-image')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-2.5-flash-preview-tts')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-live-2.5-flash')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-robotics-er-1.5-preview')).toBe(false);

    // Quota refunds cleanly on failed generation
    const beforeUsage = await getDailyAiUsage(ownerId);
    await consumeDefaultAiQuota({ userId: ownerId, kind: 'generation', bypassMinuteLimit: true });
    await refundDefaultAiQuota({ userId: ownerId, kind: 'generation' });
    const afterUsage = await getDailyAiUsage(ownerId);
    expect(afterUsage.generationUsed).toBe(beforeUsage.generationUsed);
  });

  it('P1: persists simulations with empty-payload warnings, separates Live vs Simulation filters, and tracks Simulations excluded in analytics', async () => {
    const wfRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ownerToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'QA Simulation Persistence Flow',
        graphJson: {
          name: 'QA Simulation Persistence Flow',
          nodes: [
            {
              id: 't1',
              type: 'manual_trigger',
              category: 'trigger',
              label: 'Manual Trigger',
              position: { x: 0, y: 0 },
              config: { sampleInputJson: '{}' },
            },
            {
              id: 'g1',
              type: 'gmail_create_draft',
              category: 'action',
              label: 'Create Draft',
              position: { x: 240, y: 0 },
              config: { to: 'team@domain.org', subject: 'Digest', bodyTemplate: '{{input.summary}}' },
            },
          ],
          edges: [{ id: 'e1', source: 't1', target: 'g1' }],
        },
      }),
    });
    expect(wfRes.status).toBe(201);
    const wf = (await wfRes.json()) as { workflow: { id: string } };

    // Unit check for simulator emptyPayloadWarning
    const directSim = await simulateWorkflowDag({
      graph: {
        name: 'Empty Sample Test',
        privacyMode: false,
        nodes: [
          {
            id: 't1',
            type: 'manual_trigger',
            category: 'trigger',
            label: 'Manual Trigger',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
          },
          {
            id: 'g1',
            type: 'gmail_create_draft',
            category: 'action',
            label: 'Create Draft',
            position: { x: 240, y: 0 },
            config: { to: 'team@domain.org', subject: 'Hello', bodyTemplate: '{{input.summary}}' },
          },
        ],
        edges: [{ id: 'e1', source: 't1', target: 'g1' }],
      },
      sampleInput: {},
    });
    expect(directSim.emptyPayloadWarning).toBeTruthy();
    expect(directSim.warnings.length).toBeGreaterThanOrEqual(1);

    const simApiRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${wf.workflow.id}/simulate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${ownerToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ persistSimulation: true }),
      },
    );
    expect(simApiRes.status).toBe(200);

    const simListRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/executions?type=simulation`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(simListRes.status).toBe(200);
    const simListBody = (await simListRes.json()) as {
      executions: Array<{ workflowId: string; isSimulation: boolean }>;
    };
    expect(simListBody.executions.some((e) => e.workflowId === wf.workflow.id && e.isSimulation)).toBe(
      true,
    );

    const liveListRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/executions?type=live`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    const liveListBody = (await liveListRes.json()) as {
      executions: Array<{ workflowId: string; isSimulation: boolean }>;
    };
    expect(liveListBody.executions.some((e) => e.workflowId === wf.workflow.id && e.isSimulation)).toBe(
      false,
    );

    const analyticsRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/dashboard/analytics?days=30&workflowId=${wf.workflow.id}`,
      { headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(analyticsRes.status).toBe(200);
    const analyticsBody = (await analyticsRes.json()) as {
      analytics: { totals: { totalExecutions: number; simulationExecutions: number; successRate: number | null } };
    };
    expect(analyticsBody.analytics.totals.simulationExecutions).toBeGreaterThanOrEqual(1);
    expect(analyticsBody.analytics.totals.totalExecutions).toBe(0);
    expect(analyticsBody.analytics.totals.successRate).toBeNull();

    await prisma.execution.deleteMany({ where: { workflowId: wf.workflow.id } });
    await prisma.workflow.delete({ where: { id: wf.workflow.id } });

    // P2: Leave workspace & Delete account danger-zone API verification
    const tempUser = await prisma.user.create({
      data: {
        email: `qa-temp-${Date.now()}@flowforge.local`,
        name: 'Disposable QA User',
        passwordHash: null,
      },
    });
    const tempToken = await new SignJWT({ sub: tempUser.id, email: tempUser.email, name: tempUser.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(new TextEncoder().encode(env.AUTH_SECRET));
    await prisma.workspaceMember.create({
      data: { workspaceId, userId: tempUser.id, role: 'EDITOR' },
    });

    const leaveRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/leave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tempToken}` },
    });
    expect(leaveRes.status).toBe(204);

    const delAcctRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${tempToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ confirmation: 'DELETE' }),
    });
    expect(delAcctRes.status).toBe(204);
    const deletedCheck = await prisma.user.findUnique({ where: { id: tempUser.id } });
    expect(deletedCheck).toBeNull();
  });
});

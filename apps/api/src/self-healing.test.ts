import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { prisma } from '@flowforge/database';
import type { WorkflowGraph } from '@flowforge/shared';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import {
  diagnoseAndRepairRuntimeExecution,
  selfHealWorkflow,
  type HealableWorkflowGraph,
} from './services/self-healer.js';
import { generateWorkflowWithAi, type GeminiCaller } from './ai/workflow-generator.js';
import { simulateWorkflowDag } from './engine/simulator.js';
import { executeGithubNode } from './integrations/providers/github.js';
import { executeGoogleSheetsNode } from './integrations/providers/google-sheets.js';
import { getNodeExecutor } from './engine/executors.js';
import type { NodeExecutionContext } from './engine/types.js';
import { validateWorkflowGraph } from '@flowforge/shared';

const env = loadEnv();

describe('Automatic Workflow Self-Healing', () => {
  let server: Server;
  let baseUrl = '';
  let token = '';
  let workspaceId = '';
  let ownerId = '';

  beforeAll(async () => {
    const app = createApp(env);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const owner = await prisma.user.create({
      data: {
        email: `selfheal-${Date.now()}@flowforge.local`,
        name: 'SelfHeal Tester',
        passwordHash: 'hashed',
      },
    });
    ownerId = owner.id;

    const ws = await prisma.workspace.create({
      data: {
        name: 'SelfHeal Workspace',
        slug: `selfheal-ws-${Date.now()}`,
        members: { create: { userId: ownerId, role: 'OWNER' } },
      },
    });
    workspaceId = ws.id;

    token = await new SignJWT({ sub: ownerId, email: owner.email, name: owner.name })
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
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('detects root causes, repairs 3 configuration mistakes automatically, and produces a simple summary', () => {
    const brokenGraph: HealableWorkflowGraph = {
      name: 'GitHub Commits to Sheets',
      nodes: [
        {
          id: 'n1',
          type: 'manual_trigger',
          category: 'trigger',
          label: 'Start',
          position: { x: 0, y: 0 },
          config: { sampleInputJson: '{}' },
        },
        {
          id: 'n2',
          type: 'github_list_commits',
          category: 'action',
          label: 'List Commits',
          position: { x: 200, y: 0 },
          config: { owner: 'octocat', repo: 'Hello-World', perPage: 10 },
        },
        {
          id: 'n3',
          type: 'data_transform',
          category: 'logic',
          label: 'Map Commits',
          position: { x: 400, y: 0 },
          config: {
            arrayPath: '{{input.commits}}',
            mappingsJson: JSON.stringify({ sha: '$.records[*].sha' }),
          },
        },
        {
          id: 'n4',
          type: 'google_sheets_append_rows',
          category: 'action',
          label: 'Append Sheets',
          position: { x: 600, y: 0 },
          config: {
            spreadsheetIdOrUrl: 'sheet-123',
            range: 'Sheet2!A:C',
            valuesJson: '{{input.values}}',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'n3', target: 'n4', sourceHandle: 'out', targetHandle: 'in' },
      ],
    };

    const result = selfHealWorkflow(brokenGraph);
    expect(result.healed).toBe(true);
    expect(result.fixCount).toBe(4);
    expect(result.summary).toBe('Fixed 4 issues automatically');
    expect(result.validation.valid).toBe(true);
    expect(result.validation.executionReady).toBe(true);

    const transformNode = result.graph.nodes.find((n) => n.id === 'n3');
    expect(transformNode?.config.arrayPath).toBe('commits');
    expect(String(transformNode?.config.mappingsJson)).toContain('$.sha');

    const sheetsNode = result.graph.nodes.find((n) => n.id === 'n4');
    expect(sheetsNode?.config.valuesJson).toBe('{{input}}');
  });

  it('repairs missing trigger, json_parser inputField, assert_data bounds, and invalid sheet range', () => {
    const graphNoTrigger: HealableWorkflowGraph = {
      name: 'Internships Pipeline',
      nodes: [
        {
          id: 'ai_1',
          type: 'ai_text_processor',
          category: 'action',
          label: 'Extract Internships',
          position: { x: 200, y: 100 },
          config: { promptTemplate: 'Extract internships', outputFormat: 'json' },
        },
        {
          id: 'jp_1',
          type: 'json_parser',
          category: 'transform',
          label: 'Parse JSON',
          position: { x: 400, y: 100 },
          config: { inputField: 'body' },
        },
        {
          id: 'sh_1',
          type: 'google_sheets_append_rows',
          category: 'action',
          label: 'Write Sheet2',
          position: { x: 600, y: 100 },
          config: {
            spreadsheetIdOrUrl: 'sheet-abc',
            range: 'Sheet2!bad range!!!',
            valuesJson: '',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 'ai_1', target: 'jp_1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'jp_1', target: 'sh_1', sourceHandle: 'out', targetHandle: 'in' },
      ],
    };

    const result = selfHealWorkflow(graphNoTrigger);
    expect(result.healed).toBe(true);
    expect(result.validation.valid).toBe(true);
    expect(result.validation.executionReady).toBe(true);
    expect(result.graph.nodes.some((n) => n.type === 'manual_trigger')).toBe(true);
    expect(result.graph.nodes.find((n) => n.id === 'jp_1')?.config.inputField).toBe('text');
    expect(result.graph.nodes.find((n) => n.id === 'sh_1')?.config.valuesJson).toBe('{{input}}');
    expect(result.graph.nodes.find((n) => n.id === 'sh_1')?.config.range).toBe('Sheet2!A:Z');
  });

  it('auto-heals during AI generation and simulation', async () => {
    const caller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'AI Auto-Healed Flow',
        description: 'Generated flow with subtle mapping mistake',
        detectedLanguage: 'en',
        explanation: 'Generates records and appends to Sheets.',
        nodes: [
          {
            id: 't1',
            type: 'manual_trigger',
            label: 'Start',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
            explanation: 'Starts flow',
          },
          {
            id: 'g1',
            type: 'data_generator',
            label: 'Generate',
            position: { x: 200, y: 0 },
            config: {
              recordCount: 5,
              fieldsJson: JSON.stringify([{ name: 'Title', type: 'name', prefix: 'Intern' }]),
            },
            explanation: 'Generates records',
          },
          {
            id: 's1',
            type: 'google_sheets_append_rows',
            label: 'Append',
            position: { x: 400, y: 0 },
            config: {
              spreadsheetIdOrUrl: 'sheet-xyz',
              range: 'Sheet2!A:C',
              valuesJson: '{{input.values}}',
            },
            explanation: 'Writes to sheet',
          },
        ],
        edges: [
          { id: 'e1', source: 't1', target: 'g1', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'g1', target: 's1', sourceHandle: 'out', targetHandle: 'in' },
        ],
        requiredCredentials: [],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        unsupportedRequests: [],
      }),
      model: 'gemini-2.5-flash',
      latencyMs: 50,
      usage: null,
    });

    const proposal = await generateWorkflowWithAi({ prompt: 'Generate 5 internships to Sheet2', apiKey: 'test' }, caller);
    expect(proposal.selfHealing?.healed).toBe(true);
    expect(proposal.selfHealing?.summary).toBe('Fixed 1 issue automatically');
    expect(proposal.graph.nodes.find((n) => n.id === 's1')?.config.valuesJson).toBe('{{input}}');

    // Simulate directly with a broken valuesJson -> simulator auto-heals before running
    const sim = await simulateWorkflowDag({
      graph: {
        ...proposal.graph,
        nodes: proposal.graph.nodes.map((n) =>
          n.id === 's1' ? { ...n, config: { ...n.config, valuesJson: '{{input.values}}' } } : n,
        ),
      },
    });
    expect(sim.status).toBe('SUCCESS');
    expect(sim.selfHealing?.healed).toBe(true);
    expect(sim.selfHealing?.summary).toBe('Fixed 1 issue automatically');
  });

  it('auto-heals via validate, save, simulate, and run REST API endpoints', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name: 'SelfHeal API Flow' }),
    });
    expect(createRes.status).toBe(201);
    const { workflow } = (await createRes.json()) as { workflow: { id: string; revision: number } };

    // Save draft with fixable mistakes -> auto-healed before saving
    const saveRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflow.id}/draft`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        revision: workflow.revision,
        draftGraphJson: {
          name: 'SelfHeal API Flow',
          nodes: [
            {
              id: 't1',
              type: 'manual_trigger',
              category: 'trigger',
              label: 'Start',
              position: { x: 0, y: 0 },
              config: { sampleInputJson: '{}' },
            },
            {
              id: 'g1',
              type: 'data_generator',
              category: 'action',
              label: 'Generate',
              position: { x: 200, y: 0 },
              config: {
                recordCount: 3,
                fieldsJson: JSON.stringify([{ name: 'Title', type: 'name', prefix: 'Role' }]),
              },
            },
            {
              id: 'a1',
              type: 'assert_data',
              category: 'logic',
              label: 'Check Count',
              position: { x: 400, y: 0 },
              config: { expectedCount: 99, minCount: 1 },
            },
          ],
          edges: [
            { id: 'e1', source: 't1', target: 'g1', sourceHandle: 'out', targetHandle: 'in' },
            { id: 'e2', source: 'g1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
          ],
        },
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveBody = (await saveRes.json()) as {
      workflow: { revision: number };
      selfHealing: { healed: boolean; summary: string };
    };
    expect(saveBody.selfHealing.healed).toBe(true);
    expect(saveBody.selfHealing.summary).toBe('Fixed 1 issue automatically');

    // Explicit validate endpoint
    const valRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/workflows/${workflow.id}/validate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    expect(valRes.status).toBe(200);
    const valBody = (await valRes.json()) as {
      valid: boolean;
      executionReady: boolean;
      graph: WorkflowGraph;
    };
    expect(valBody.valid).toBe(true);
    expect(valBody.executionReady).toBe(true);
    expect(valBody.graph.nodes.find((n) => n.id === 'a1')?.config.expectedCount).toBe(3);

    // Run endpoint auto-heals if draft still had an issue
    const runRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${workspaceId}/executions/workflows/${workflow.id}/run`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    );
    expect(runRes.status).toBe(202);
  });

  it('exposes number, title, state, author, created_at, and html_url from github_list_issues', async () => {
    const mockGithubFetch = (async () =>
      new Response(
        JSON.stringify([
          {
            id: 101,
            number: 42,
            title: 'Fix self-healing pipeline',
            state: 'open',
            user: { login: 'octocat' },
            created_at: '2026-12-29T10:00:00Z',
            html_url: 'https://github.com/octocat/sample-repo/issues/42',
            labels: [{ name: 'bug' }],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const ctx: NodeExecutionContext = {
      executionId: 'exec-gh',
      workflowId: 'wf-gh',
      workspaceId,
      triggerType: 'manual',
      nodeId: 'gh1',
      nodeOutputs: {},
    };

    const res = await executeGithubNode(
      'github_list_issues',
      { owner: 'octocat', repo: 'sample-repo', state: 'open' },
      { trigger: {}, input: {}, nodes: {} },
      ctx,
      'ghp_testtoken',
      mockGithubFetch,
    );

    const out = res.output as { issues: Array<Record<string, unknown>>; count: number };
    expect(out.count).toBe(1);
    expect(out.issues[0]).toMatchObject({
      number: 42,
      title: 'Fix self-healing pipeline',
      state: 'open',
      author: 'octocat',
      created_at: '2026-12-29T10:00:00Z',
      html_url: 'https://github.com/octocat/sample-repo/issues/42',
    });
  });

  it('catches invalid required/unique fields, unquoted ranges, ambiguous inputs, redundant create nodes, and repairs them with before/after', () => {
    const graphWithAllMistakes: HealableWorkflowGraph = {
      name: 'Multi-issue GitHub to Sheets',
      nodes: [
        {
          id: 't1',
          type: 'schedule_trigger',
          category: 'trigger',
          label: 'Every Morning',
          position: { x: 0, y: 0 },
          config: { cronExpression: '0 9 * * *' },
        },
        {
          id: 'gh1',
          type: 'github_list_issues',
          category: 'action',
          label: 'Fetch Issues',
          position: { x: 200, y: 0 },
          config: { owner: 'octocat', repo: 'sample-repo', state: 'open' },
        },
        {
          id: 'cs1',
          type: 'google_sheets_create_spreadsheet',
          category: 'action',
          label: 'Redundant Create',
          position: { x: 200, y: 150 },
          config: { title: 'Unused', sheetTitle: 'Sheet1' },
        },
        {
          id: 'a1',
          type: 'assert_data',
          category: 'logic',
          label: 'Validate Issues',
          position: { x: 400, y: 0 },
          config: {
            requiredFields: 'title, url, nonexistent_col',
            uniqueField: 'link',
          },
        },
        {
          id: 's1',
          type: 'google_sheets_append_rows',
          category: 'action',
          label: 'Save Issues',
          position: { x: 600, y: 0 },
          config: {
            spreadsheetIdOrUrl: 'existing-sheet-123',
            range: 'GitHub Issues!A:D',
            valuesJson: '{{input}}',
            dedupeKeyField: 'url',
          },
        },
      ],
      edges: [
        { id: 'e1', source: 't1', target: 'gh1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e2', source: 'gh1', target: 'a1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e3', source: 'a1', target: 's1', sourceHandle: 'out', targetHandle: 'in' },
        { id: 'e4', source: 'cs1', target: 's1', sourceHandle: 'out', targetHandle: 'in' },
      ],
    };

    const preValidation = validateWorkflowGraph(graphWithAllMistakes.nodes, graphWithAllMistakes.edges);
    const preCodes = new Set(preValidation.issues.map((i) => i.code));
    expect(preCodes.has('MISSING_UPSTREAM_FIELD')).toBe(true);
    expect(preCodes.has('UNQUOTED_SHEET_RANGE')).toBe(true);
    expect(preCodes.has('AMBIGUOUS_UPSTREAM_INPUT')).toBe(true);

    const healed = selfHealWorkflow(graphWithAllMistakes);
    expect(healed.healed).toBe(true);
    expect(healed.validation.valid).toBe(true);
    // Redundant create node removed
    expect(healed.graph.nodes.some((n) => n.id === 'cs1')).toBe(false);
    // Required & unique fields repaired
    const assertNode = healed.graph.nodes.find((n) => n.id === 'a1');
    expect(assertNode?.config.requiredFields).toBe('title, html_url');
    expect(assertNode?.config.uniqueField).toBe('html_url');
    // Range quoted & dedupeKeyField repaired
    const sheetsNode = healed.graph.nodes.find((n) => n.id === 's1');
    expect(sheetsNode?.config.range).toBe("'GitHub Issues'!A:D");
    expect(sheetsNode?.config.dedupeKeyField).toBe('html_url');
    // Every fix includes before/after metadata
    expect(healed.fixes.every((f) => f.before !== undefined && f.after !== undefined)).toBe(true);
  });

  it('auto-creates missing sheet tab and handles runtime auth vs zero-row silent failures', async () => {
    // 1. Runtime auth failure is never retried and surfaces "reconnect your account"
    const authDiag = diagnoseAndRepairRuntimeExecution({
      graph: {
        name: 'Auth Flow',
        nodes: [
          {
            id: 's1',
            type: 'google_sheets_append_rows',
            category: 'action',
            label: 'Sheets',
            position: { x: 0, y: 0 },
            config: { spreadsheetIdOrUrl: 's1', range: 'Sheet1!A:C', valuesJson: '{{input}}' },
          },
        ],
        edges: [],
      },
      status: 'FAILED',
      errorMessage: 'Google Sheets authentication expired or invalid (401)',
      nodeResults: {},
    });
    expect(authDiag.isAuthFailure).toBe(true);
    expect(authDiag.shouldRetry).toBe(false);
    expect(authDiag.authErrorMessage?.toLowerCase()).toContain('reconnect your account');

    // 2. Zero-row silent failure detected and repaired
    const zeroRowDiag = diagnoseAndRepairRuntimeExecution({
      graph: {
        name: 'Zero Row Flow',
        nodes: [
          {
            id: 'gh1',
            type: 'github_list_issues',
            category: 'action',
            label: 'Fetch',
            position: { x: 0, y: 0 },
            config: { owner: 'o', repo: 'r', state: 'open' },
          },
          {
            id: 's1',
            type: 'google_sheets_append_rows',
            category: 'action',
            label: 'Append',
            position: { x: 200, y: 0 },
            config: { spreadsheetIdOrUrl: 's1', range: 'Sheet1!A:C', valuesJson: '{{input.wrongPath}}' },
          },
        ],
        edges: [{ id: 'e1', source: 'gh1', target: 's1', sourceHandle: 'out', targetHandle: 'in' }],
      },
      status: 'SUCCESS',
      nodeResults: {
        gh1: { issues: [{ number: 1, title: 'Bug' }], count: 1 },
        s1: { updatedRows: 0, metrics: { inserted: 0, skipped: 0 } },
      },
    });
    expect(zeroRowDiag.zeroRowFailure).toBe(true);
    expect(zeroRowDiag.shouldRetry).toBe(true);
    expect(zeroRowDiag.healed.graph.nodes.find((n) => n.id === 's1')?.config.valuesJson).toBe('{{input}}');

    // 3. Acceptance test: generate & run "Every morning, fetch open GitHub issues from octocat/sample-repo..."
    const acceptanceCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'Morning GitHub Issues to Sheets',
        description: 'Fetches open GitHub issues and saves them to GitHub Issues tab.',
        detectedLanguage: 'en',
        explanation: 'Runs every morning to sync open issues.',
        nodes: [
          {
            id: 'n1',
            type: 'schedule_trigger',
            label: 'Every Morning',
            position: { x: 0, y: 0 },
            config: { cronExpression: '0 8 * * *' },
            explanation: 'Daily trigger',
          },
          {
            id: 'n2',
            type: 'github_list_issues',
            label: 'Fetch Open Issues',
            position: { x: 200, y: 0 },
            config: { owner: 'octocat', repo: 'sample-repo', state: 'open' },
            explanation: 'Fetches open issues',
          },
          {
            id: 'n3',
            type: 'data_transform',
            label: 'Format Issue Rows',
            position: { x: 400, y: 0 },
            config: {
              arrayPath: 'records',
              mappingsJson: JSON.stringify({
                Title: '$.records[*].title',
                State: '$.records[*].state',
                'Created Date': '$.records[*].created',
                'Issue Link': '$.records[*].url',
              }),
            },
            explanation: 'Maps issue fields',
          },
          {
            id: 'n4',
            type: 'google_sheets_append_rows',
            label: 'Save to GitHub Issues',
            position: { x: 600, y: 0 },
            config: {
              spreadsheetIdOrUrl: 'sheet-accept-1',
              range: 'GitHub Issues!A:D',
              valuesJson: '{{input.values}}',
              valueInputOption: 'USER_ENTERED',
              columnOrder: 'Title, State, Created Date, Issue Link',
            },
            explanation: 'Appends and formats rows',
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
      latencyMs: 40,
      usage: null,
    });

    const proposal = await generateWorkflowWithAi(
      {
        prompt:
          'Every morning, fetch open GitHub issues from octocat/sample-repo and save title, state, created date, and issue link to a Google Sheet tab named GitHub Issues',
        apiKey: 'test-key',
      },
      acceptanceCaller,
    );

    expect(proposal.selfHealing?.healed).toBe(true);
    const n3 = proposal.graph.nodes.find((n) => n.id === 'n3')!;
    const n4 = proposal.graph.nodes.find((n) => n.id === 'n4')!;
    expect(n3.config.arrayPath).toBe('issues');
    expect(n4.config.range).toBe("'GitHub Issues'!A:D");
    expect(n4.config.valuesJson).toBe('{{input}}');

    // Execute the repaired nodes end-to-end with mocked GitHub & Sheets APIs (missing tab auto-created)
    const ctx: NodeExecutionContext = {
      executionId: 'exec-accept',
      workflowId: 'wf-accept',
      workspaceId,
      triggerType: 'schedule',
      nodeId: 'n2',
      nodeOutputs: {},
    };

    const ghRes = await executeGithubNode(
      'github_list_issues',
      n2Config(proposal.graph),
      { trigger: {}, input: {}, nodes: {} },
      ctx,
      'ghp_test',
      (async () =>
        new Response(
          JSON.stringify([
            {
              id: 1,
              number: 7,
              title: 'Support auto-healing',
              state: 'open',
              user: { login: 'octocat' },
              created_at: '2026-12-29T08:00:00Z',
              html_url: 'https://github.com/octocat/sample-repo/issues/7',
              labels: [],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    );

    const transformExec = getNodeExecutor('data_transform')!;
    const trRes = await transformExec({
      node: n3,
      input: ghRes.output,
      context: ctx,
    });

    let tabAdded = false;
    let formatted = false;
    let writtenRows: unknown[][] = [];
    const sheetsMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(
          JSON.stringify({ sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes(':batchUpdate') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { requests: Array<Record<string, unknown>> };
        if (body.requests.some((r) => 'addSheet' in r)) {
          tabAdded = true;
          return new Response(
            JSON.stringify({ replies: [{ addSheet: { properties: { sheetId: 555, title: 'GitHub Issues' } } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        formatted = true;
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
      n4.config,
      { trigger: {}, input: trRes.output, nodes: { n2: ghRes.output, n3: trRes.output } },
      ctx,
      'ya29.mock',
      sheetsMock,
    );

    expect(tabAdded).toBe(true);
    expect(formatted).toBe(true);
    expect((shRes.output as { tabCreated?: boolean; formattingApplied: boolean }).tabCreated).toBe(true);
    expect((shRes.output as { formattingApplied: boolean }).formattingApplied).toBe(true);
    expect(writtenRows[0]).toEqual(['Title', 'State', 'created_at', 'html_url']);
    expect(writtenRows[1]).toEqual([
      'Support auto-healing',
      'open',
      '2026-12-29T08:00:00Z',
      'https://github.com/octocat/sample-repo/issues/7',
    ]);
  });
});

function n2Config(graph: { nodes: Array<{ id: string; config: Record<string, unknown> }> }) {
  return graph.nodes.find((n) => n.id === 'n2')!.config;
}

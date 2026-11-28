import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { detectPromptLanguage, layoutWorkflowDag } from '@flowforge/shared';
import { createApp } from './app.js';
import { classifyGeminiError } from './ai/gemini-client.js';
import {
  editWorkflowWithAi,
  generateWorkflowWithAi,
  type GeminiCaller,
} from './ai/workflow-generator.js';

dotenv.config({ path: '../../.env' });

describe('Phase 5: AI Workflow Generator Unit & Repair Tests', () => {
  it('detects English, Hindi, and Bengali prompts accurately', () => {
    expect(detectPromptLanguage('Fetch daily internships from API')).toBe('en');
    expect(detectPromptLanguage('हर सुबह एक API से डेटा लाएं')).toBe('hi');
    expect(detectPromptLanguage('একটি API থেকে ডেটা এনে ফিল্টার করুন')).toBe('bn');
  });

  it('generates a valid public API data processing workflow with DAG layout', async () => {
    const mockCaller: GeminiCaller = async () => ({
      model: 'gemini-2.5-flash',
      latencyMs: 120,
      usage: { promptTokenCount: 200, candidatesTokenCount: 150, totalTokenCount: 350 },
      text: JSON.stringify({
        name: 'Public API Data Processor',
        description: 'Fetch todos, filter completed, and save.',
        detectedLanguage: 'en',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Manual Start', config: { sampleInputJson: '{}' }, explanation: 'Starts manually' },
          { id: 'n2', type: 'http_request', label: 'Fetch Todos', config: { method: 'GET', url: 'https://jsonplaceholder.typicode.com/todos' }, explanation: 'Fetches todo list' },
          { id: 'n3', type: 'filter', label: 'Completed Filter', config: { field: 'completed', operator: 'equals', value: 'true', combinator: 'AND' }, explanation: 'Keeps completed items' },
          { id: 'n4', type: 'save_result', label: 'Save Todos', config: { resultName: 'todos', selectedFields: '*', format: 'json' }, explanation: 'Persists output' },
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
        assumptions: ['Assumed JSON array response'],
        explanation: 'Fetches public todos and filters completed entries.',
        unsupportedRequests: [],
      }),
    });

    const proposal = await generateWorkflowWithAi(
      { prompt: 'Fetch todos and filter completed', apiKey: 'test-key' },
      mockCaller,
    );

    expect(proposal.graph.nodes).toHaveLength(4);
    expect(proposal.graph.nodes[0]!.position.x).toBe(80);
    expect(proposal.graph.nodes[1]!.position.x).toBe(380);
    expect(proposal.graph.nodes[2]!.position.x).toBe(680);
    expect(proposal.meta.repairAttempts).toBe(0);
  });

  it('generates AI document summarization & conditional branching workflows', async () => {
    const aiDocCaller: GeminiCaller = async () => ({
      model: 'gemini-2.5-flash',
      latencyMs: 90,
      usage: null,
      text: JSON.stringify({
        name: 'AI Document Summarizer',
        description: 'Summarize text with Gemini',
        detectedLanguage: 'en',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Input', config: {}, explanation: 'Input' },
          { id: 'n2', type: 'ai_text_processor', label: 'Summarize', config: { provider: 'gemini', model: 'gemini-2.5-flash', prompt: 'Summarize' }, explanation: 'Calls Gemini' },
          { id: 'n3', type: 'save_result', label: 'Save', config: { resultName: 'summary', format: 'json' }, explanation: 'Saves summary' },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        ],
        requiredCredentials: [{ nodeId: 'n2', provider: 'gemini', reason: 'Required for Gemini API' }],
        explanation: 'Summarizes input text.',
      }),
    });

    const docRes = await generateWorkflowWithAi({ prompt: 'Summarize docs', apiKey: 'k' }, aiDocCaller);
    expect(docRes.requiredCredentials[0]?.provider).toBe('gemini');

    const branchCaller: GeminiCaller = async () => ({
      model: 'gemini-2.5-flash',
      latencyMs: 85,
      usage: null,
      text: JSON.stringify({
        name: 'Conditional Branch Flow',
        detectedLanguage: 'en',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Start' },
          { id: 'n2', type: 'if_else', label: 'Check 200', config: { leftOperand: '{{input.status}}', operator: 'equals', rightOperand: '200' }, explanation: 'Branch' },
          { id: 'n3', type: 'console_output', label: 'OK', config: { messageTemplate: 'OK', level: 'info' }, explanation: 'True' },
          { id: 'n4', type: 'console_output', label: 'Fail', config: { messageTemplate: 'Fail', level: 'warn' }, explanation: 'False' },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'true', targetHandle: 'in' },
          { id: 'e3', source: 'n2', target: 'n4', sourceHandle: 'false', targetHandle: 'in' },
        ],
        explanation: 'Routes based on status.',
      }),
    });

    const branchRes = await generateWorkflowWithAi({ prompt: 'Branch on status', apiKey: 'k' }, branchCaller);
    expect(branchRes.graph.edges).toHaveLength(3);
  });

  it('supports Hindi and Bengali prompts', async () => {
    const caller: GeminiCaller = async (_sys, usr) => ({
      model: 'gemini-2.5-flash',
      latencyMs: 50,
      usage: null,
      text: JSON.stringify({
        name: usr.includes('Target language hint: hi') ? 'दैनिक वर्कफ़्लो' : 'দৈনিক ওয়ার্কফ্লো',
        detectedLanguage: usr.includes('Target language hint: hi') ? 'hi' : 'bn',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Trigger' },
          { id: 'n2', type: 'console_output', label: 'Log', config: { messageTemplate: '{{input}}', level: 'info' }, explanation: 'Output' },
        ],
        edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
        explanation: 'Generated in user language.',
      }),
    });

    const hi = await generateWorkflowWithAi({ prompt: 'हर सुबह डेटा लॉग करें', apiKey: 'k' }, caller);
    expect(hi.detectedLanguage).toBe('hi');

    const bn = await generateWorkflowWithAi({ prompt: 'প্রতিদিন ডেটা লগ করুন', apiKey: 'k' }, caller);
    expect(bn.detectedLanguage).toBe('bn');
  });

  it('supports conversational workflow editing and computes diff', async () => {
    const currentGraph = {
      name: 'API Flow',
      privacyMode: false,
      nodes: layoutWorkflowDag(
        [
          { id: 'n1', type: 'manual_trigger', category: 'trigger', label: 'Start', config: {} },
          { id: 'n2', type: 'http_request', category: 'action', label: 'Fetch', config: { method: 'GET', url: 'https://api.example.com' } },
        ],
        [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
      ),
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
    };

    const editCaller: GeminiCaller = async () => ({
      model: 'gemini-2.5-flash',
      latencyMs: 110,
      usage: null,
      text: JSON.stringify({
        name: 'API Flow',
        detectedLanguage: 'en',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Start' },
          { id: 'n2', type: 'http_request', label: 'Fetch', config: { method: 'GET', url: 'https://api.example.com' }, explanation: 'Fetch' },
          { id: 'n3', type: 'filter', label: 'Filter Completed', config: { field: 'completed', operator: 'equals', value: 'true', combinator: 'AND' }, explanation: 'Filter' },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        ],
        changeSummary: ['Added Filter Completed node after Fetch'],
        explanation: 'Added filter step.',
      }),
    });

    const edited = await editWorkflowWithAi(
      { instruction: 'Add a filter after HTTP Request', currentGraph, apiKey: 'k' },
      editCaller,
    );

    expect(edited.diff.addedNodes).toEqual(['Filter Completed']);
    expect(edited.diff.addedEdges).toBe(1);
  });

  it('repairs malformed/unsupported AI output on bounded retry and rejects persistent failures', async () => {
    let calls = 0;
    const repairCaller: GeminiCaller = async () => {
      calls++;
      if (calls === 1) {
        return {
          model: 'gemini-2.5-flash',
          latencyMs: 40,
          usage: null,
          text: JSON.stringify({
            name: 'Bad Flow',
            nodes: [{ id: 'n1', type: 'unsupported_slack_node', label: 'Slack', config: {} }],
            edges: [],
          }),
        };
      }
      return {
        model: 'gemini-2.5-flash',
        latencyMs: 45,
        usage: null,
        text: JSON.stringify({
          name: 'Repaired Flow',
          nodes: [{ id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Start' }],
          edges: [],
          explanation: 'Repaired using manual_trigger.',
        }),
      };
    };

    const repaired = await generateWorkflowWithAi({ prompt: 'Test repair', apiKey: 'k' }, repairCaller);
    expect(repaired.meta.repairAttempts).toBe(1);
    expect(repaired.graph.nodes[0]!.type).toBe('manual_trigger');

    const alwaysMalformed: GeminiCaller = async () => ({
      model: 'gemini-2.5-flash',
      latencyMs: 20,
      usage: null,
      text: 'not json at all',
    });

    await expect(
      generateWorkflowWithAi({ prompt: 'Fail', apiKey: 'k' }, alwaysMalformed),
    ).rejects.toThrow(/invalid workflow/i);
  });

  it('classifies Gemini invalid API key, quota exhaustion, and unavailable model errors', () => {
    expect(classifyGeminiError(new Error('API_KEY_INVALID 401')).code).toBe('GEMINI_INVALID_KEY');
    expect(classifyGeminiError(new Error('429 RESOURCE_EXHAUSTED quota')).code).toBe('GEMINI_QUOTA_EXCEEDED');
    expect(classifyGeminiError(new Error('404 model not found')).code).toBe('GEMINI_MODEL_UNAVAILABLE');
  });
});

describe('Phase 5F: AI REST API Security, RBAC & Draft Approval', () => {
  let server: Server;
  let baseUrl: string;
  const runId = `p5-${Date.now().toString(36)}`;
  const encryptionKey =
    process.env.ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const authSecret =
    process.env.AUTH_SECRET ?? 'test_auth_secret_at_least_32_characters_long';

  let ownerToken = '';
  let ownerWsId = '';
  let viewerToken = '';
  let otherToken = '';

  beforeAll(async () => {
    const app = createApp({
      NODE_ENV: 'test',
      API_PORT: 0,
      CORS_ORIGIN: 'http://localhost:3000',
      LOG_LEVEL: 'error',
      AUTH_SECRET: authSecret,
      ENCRYPTION_KEY: encryptionKey,
      GEMINI_API_KEY: '', // Explicitly unconfigured for missing-credential test
      GEMINI_DEFAULT_MODEL: 'gemini-2.5-flash',
      AI_REQUEST_TIMEOUT_MS: 25000,
      AI_MAX_OUTPUT_TOKENS: 4096,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const regOwner = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P5 Owner',
        email: `p5-owner-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    const ownerBody = (await regOwner.json()) as { token: string; workspace: { id: string } };
    ownerToken = ownerBody.token;
    ownerWsId = ownerBody.workspace.id;

    const regViewer = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P5 Viewer',
        email: `p5-viewer-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    viewerToken = ((await regViewer.json()) as { token: string }).token;

    await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ email: `p5-viewer-${runId}@test.local`, role: WorkspaceRole.VIEWER }),
    });

    const regOther = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P5 Other',
        email: `p5-other-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    otherToken = ((await regOther.json()) as { token: string }).token;
  });

  afterAll(async () => {
    const emails = [
      `p5-owner-${runId}@test.local`,
      `p5-viewer-${runId}@test.local`,
      `p5-other-${runId}@test.local`,
    ];
    await prisma.workspace.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('returns GEMINI_NOT_CONFIGURED when no key is set and enforces workspace/VIEWER RBAC', async () => {
    // Missing Gemini key
    const genRes = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ prompt: 'Build a workflow' }),
    });
    expect(genRes.status).toBe(400);
    const genBody = (await genRes.json()) as { error: { code: string } };
    expect(genBody.error.code).toBe('GEMINI_NOT_CONFIGURED');

    // VIEWER cannot generate or approve drafts
    const viewerGen = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ prompt: 'Build a workflow' }),
    });
    expect(viewerGen.status).toBe(403);

    // Cross-workspace user rejected
    const crossStatus = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/ai/status`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    expect(crossStatus.status).toBe(403);
  });

  it('approve-draft always persists status DRAFT and never auto-executes', async () => {
    const res = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/ai/approve-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        promptSummary: 'Daily API fetch',
        graph: {
          name: 'Approved AI Draft',
          nodes: [
            {
              id: 'n1',
              type: 'manual_trigger',
              category: 'trigger',
              label: 'Start',
              position: { x: 80, y: 100 },
              config: {},
            },
          ],
          edges: [],
        },
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { workflow: { id: string; status: string } };
    expect(body.workflow.status).toBe('DRAFT');

    const execCount = await prisma.execution.count({ where: { workflowId: body.workflow.id } });
    expect(execCount).toBe(0);
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { prisma, encryptSecret } from '@flowforge/database';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import {
  consumeOAuthStateRecord,
  createOAuthStateRecord,
  getValidGoogleAccessToken,
} from './integrations/oauth/google.js';
import { safeExternalRequest, ProviderApiError } from './integrations/http-client.js';
import { executeGithubNode, verifyGithubCredential } from './integrations/providers/github.js';
import {
  buildGoogleSheetsFormattingRequests,
  executeGoogleSheetsNode,
  extractSheetName,
  extractSpreadsheetId,
  inferColumnWidthPx,
  normalizeDateToYyyyMmDd,
  sanitizeSheetCell,
} from './integrations/providers/google-sheets.js';
import { executeGmailNode, sanitizeHtmlForEmail } from './integrations/providers/gmail.js';
import { executeTelegramNode, verifyTelegramCredential } from './integrations/providers/telegram.js';
import { generateWorkflowWithAi } from './ai/workflow-generator.js';
import { getNodeExecutor, PermanentNodeError } from './engine/executors.js';
import { executeWorkflowDag } from './engine/dag-runner.js';
import { resolveExpressionValue } from './engine/expressions.js';
import type { NodeExecutionContext } from './engine/types.js';
import type { ExpressionScope } from './engine/expressions.js';

const env = loadEnv();
const app = createApp(env);

async function mintAuthHeader(userId: string, secret: string): Promise<string> {
  const key = new TextEncoder().encode(secret);
  const token = await new SignJWT({ email: 'test@example.com' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('2m')
    .sign(key);
  return `Bearer ${token}`;
}

function mockContext(): NodeExecutionContext {
  return {
    executionId: 'exec-1',
    workflowId: 'wf-1',
    workspaceId: 'ws-1',
    workflowStartedAt: new Date().toISOString(),
    triggerType: 'manual',
    signal: new AbortController().signal,
    limits: {
      maxWorkflowDurationMs: 60000,
      maxNodeDurationMs: 15000,
      maxNodeConcurrency: 4,
      maxPayloadBytes: 512 * 1024,
      maxHttpResponseBytes: 1024 * 1024,
      maxLogBytes: 32 * 1024,
      maxRetryAttempts: 2,
      maxDelaySeconds: 60,
    },
    nodeOutputs: {},
    getCredential: async () => 'mock-secret',
    log: () => {},
  };
}

const emptyScope: ExpressionScope = {
  input: {},
  nodes: {},
  execution: { id: 'exec-1', startedAt: new Date().toISOString(), workflowId: 'wf-1', triggerType: 'manual' },
};

describe('Phase 6: External Integrations & Security', () => {
  let ownerId = '';
  let workspaceId = '';
  let viewerId = '';
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    const suffix = Date.now().toString(36);
    const owner = await prisma.user.create({
      data: { email: `p6-owner-${suffix}@example.com`, name: 'P6 Owner' },
    });
    const viewer = await prisma.user.create({
      data: { email: `p6-viewer-${suffix}@example.com`, name: 'P6 Viewer' },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: `P6 Workspace ${suffix}`,
        slug: `p6-ws-${suffix}`,
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: viewer.id, role: 'VIEWER' },
          ],
        },
      },
    });
    ownerId = owner.id;
    viewerId = viewer.id;
    workspaceId = ws.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('enforces OAuth state single-use replay protection and expiration', async () => {
    const { state } = await createOAuthStateRecord({
      provider: 'google_sheets',
      workspaceId,
      userId: ownerId,
      scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    });

    const consumed = await consumeOAuthStateRecord(state, 'google_sheets');
    expect(consumed.workspaceId).toBe(workspaceId);

    // Replay must fail
    await expect(consumeOAuthStateRecord(state, 'google_sheets')).rejects.toThrow(
      /already been used/i,
    );
  });

  it('deduplicates concurrent Google OAuth token refreshes and encrypts updated tokens', async () => {
    const initialPayload = JSON.stringify({
      accessToken: 'expired-access-token',
      refreshToken: 'refresh-tok-123',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const enc = encryptSecret(initialPayload, env.ENCRYPTION_KEY);
    const cred = await prisma.credential.create({
      data: {
        workspaceId,
        createdById: ownerId,
        name: `Google Refresh Test ${Date.now()}`,
        provider: 'google_sheets',
        authType: 'oauth2',
        ...enc,
        maskedPreview: '****oken',
      },
    });

    let refreshCalls = 0;
    const mockFetch = (async () => {
      refreshCalls++;
      await new Promise((r) => setTimeout(r, 25));
      return new Response(
        JSON.stringify({ access_token: 'fresh-access-token', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const [t1, t2] = await Promise.all([
      getValidGoogleAccessToken({
        credentialId: cred.id,
        encryptionKey: env.ENCRYPTION_KEY,
        fetchFn: mockFetch,
      }),
      getValidGoogleAccessToken({
        credentialId: cred.id,
        encryptionKey: env.ENCRYPTION_KEY,
        fetchFn: mockFetch,
      }),
    ]);

    expect(t1).toBe('fresh-access-token');
    expect(t2).toBe('fresh-access-token');
    expect(refreshCalls).toBe(1);
  });

  it('blocks SSRF redirects and skips retries on non-idempotent write operations', async () => {
    let attempts = 0;
    const writeFetch = (async () => {
      attempts++;
      return new Response('Upstream error', { status: 500 });
    }) as typeof fetch;

    await expect(
      safeExternalRequest({
        method: 'POST',
        url: 'https://api.example.com/send',
        isWriteOperation: true,
        maxRetries: 3,
        fetchFn: writeFetch,
        lookupFn: async () => [{ address: '93.184.216.34' }],
      }),
    ).rejects.toThrow(ProviderApiError);
    expect(attempts).toBe(1);

    const redirectFetch = (async () =>
      new Response(null, {
        status: 302,
        headers: { Location: 'http://127.0.0.1/admin' },
      })) as typeof fetch;

    await expect(
      safeExternalRequest({
        method: 'GET',
        url: 'https://api.example.com/redirect',
        fetchFn: redirectFetch,
        lookupFn: async () => [{ address: '93.184.216.34' }],
      }),
    ).rejects.toThrow(/private or reserved range/i);
  });

  it('executes GitHub credential verification and issue listing/creation with mocked API', async () => {
    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/user')) {
        return new Response(JSON.stringify({ id: 1, login: 'octocat', name: 'Octocat' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'x-oauth-scopes': 'repo, read:user' },
        });
      }
      if (url.includes('/issues')) {
        return new Response(
          JSON.stringify([
            { id: 10, number: 1, title: 'Bug 1', state: 'open', html_url: 'https://github.com/octocat/Hello-World/issues/1', labels: [] },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const verify = await verifyGithubCredential('ghp_test_token_12345', mockFetch);
    expect(verify.healthy).toBe(true);
    expect(verify.accountName).toBe('octocat');
    expect(verify.scopes).toEqual(['repo', 'read:user']);

    const listRes = await executeGithubNode(
      'github_list_issues',
      { owner: 'octocat', repo: 'Hello-World', state: 'open' },
      emptyScope,
      mockContext(),
      'ghp_test_token_12345',
      mockFetch,
    );
    expect((listRes.output as { count: number }).count).toBe(1);
  });

  it('prevents spreadsheet formula injection and duplicate rows in Google Sheets', async () => {
    expect(extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1AbCDefGhiJk/edit#gid=0')).toBe(
      '1AbCDefGhiJk',
    );
    expect(sanitizeSheetCell('=CMD("calc")', true)).toBe("'=CMD(\"calc\")");

    let appendedBody: { values?: unknown[][] } = {};
    const mockFetch = (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST' && url.includes(':append')) {
        appendedBody = JSON.parse(String(init.body)) as { values?: unknown[][] };
        return new Response(
          JSON.stringify({ updates: { updatedRange: 'Sheet1!A2:B2', updatedRows: 1 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ values: [['id', 'title'], ['1', 'Existing']] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const res = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: '1AbCDefGhiJk',
        range: 'Sheet1!A:B',
        valuesJson: JSON.stringify([
          { id: '1', title: 'Existing' },
          { id: '2', title: '=HYPERLINK("http://evil")' },
        ]),
        dedupeKeyField: 'id',
        escapeFormulaInjection: true,
      },
      emptyScope,
      mockContext(),
      'ya29.mock-token',
      mockFetch,
    );

    expect((res.output as { updatedRows: number }).updatedRows).toBe(1);
    expect(appendedBody.values?.[0]?.[1]).toBe("'=HYPERLINK(\"http://evil\")");
  });

  it('enforces Gmail outbound approval guard and sanitizes HTML', async () => {
    expect(sanitizeHtmlForEmail('<p>Hello</p><script>alert(1)</script>')).toBe('<p>Hello</p>');

    await expect(
      executeGmailNode(
        'gmail_send_message',
        { to: 'a@example.com', subject: 'Hi', body: 'Test', approved: false },
        emptyScope,
        mockContext(),
        'ya29.mock-token',
      ),
    ).rejects.toThrow(/Explicitly Approve Outbound Send/i);

    const mockFetch = (async () =>
      new Response(JSON.stringify({ id: 'msg-1', threadId: 'thr-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const sent = await executeGmailNode(
      'gmail_send_message',
      { to: 'a@example.com', subject: 'Hi', body: 'Test', approved: true },
      emptyScope,
      mockContext(),
      'ya29.mock-token',
      mockFetch,
    );
    expect((sent.output as { messageId: string }).messageId).toBe('msg-1');
  });

  it('verifies Telegram bot token via getMe and redacts bot token from errors', async () => {
    const botToken = '123456:SECRET_BOT_TOKEN_XYZ';
    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({ ok: true, result: { id: 99, username: 'flowforge_test_bot' } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ ok: false, error_code: 400, description: `Bad request with ${botToken}` }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const verified = await verifyTelegramCredential(botToken, mockFetch);
    expect(verified.healthy).toBe(true);
    expect(verified.accountName).toBe('@flowforge_test_bot');

    await expect(
      executeTelegramNode(
        'telegram_send_message',
        { chatId: '-100123', text: 'Hello' },
        emptyScope,
        mockContext(),
        botToken,
        mockFetch,
      ),
    ).rejects.toSatisfy((err: Error) => !err.message.includes(botToken));
  });

  it('enforces RBAC on credential & integration endpoints and never returns plaintext secrets', async () => {
    const ownerAuth = await mintAuthHeader(ownerId, env.AUTH_SECRET);
    const viewerAuth = await mintAuthHeader(viewerId, env.AUTH_SECRET);

    const createRes = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/credentials`, {
      method: 'POST',
      headers: { Authorization: ownerAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'TG Bot', provider: 'telegram', authType: 'bot_token', secret: '999:my_secret_token' }),
    });
    expect(createRes.status).toBe(201);
    const createBody = await createRes.json();
    expect(JSON.stringify(createBody)).not.toContain('my_secret_token');

    // VIEWER cannot create or delete credentials
    const viewerCreate = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/credentials`, {
      method: 'POST',
      headers: { Authorization: viewerAuth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Denied', provider: 'github', secret: 'ghp_12345' }),
    });
    expect(viewerCreate.status).toBe(403);

    const listIntegrations = await fetch(`${baseUrl}/api/v1/workspaces/${workspaceId}/integrations`, {
      headers: { Authorization: viewerAuth },
    });
    expect(listIntegrations.status).toBe(200);
    const listBody = (await listIntegrations.json()) as { integrations: unknown[] };
    expect(listBody.integrations.length).toBeGreaterThanOrEqual(5);
  });

  it('generates valid integration workflows with AI using NODE_REGISTRY', async () => {
    const mockGemini = async () => ({
      text: JSON.stringify({
        name: 'GitHub Issue Summary',
        description: 'List open GitHub issues and save them.',
        detectedLanguage: 'en',
        nodes: [
          { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Manual trigger' },
          {
            id: 'n2',
            type: 'github_list_issues',
            label: 'List Issues',
            config: { owner: 'octocat', repo: 'Hello-World', state: 'open' },
            explanation: 'Fetches open issues from GitHub',
          },
          { id: 'n3', type: 'save_result', label: 'Save', config: { resultName: 'issues' }, explanation: 'Saves output' },
        ],
        edges: [
          { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
          { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
        ],
        requiredCredentials: [{ nodeId: 'n2', provider: 'github', reason: 'GitHub token required' }],
        missingParameters: [],
        clarificationQuestions: [],
        warnings: [],
        assumptions: [],
        explanation: 'Lists GitHub issues and saves them.',
        unsupportedRequests: [],
      }),
      model: 'gemini-3.5-flash-lite',
      latencyMs: 120,
      usage: null,
    });

    const proposal = await generateWorkflowWithAi(
      { prompt: 'List open issues from octocat/Hello-World on GitHub and save them', language: 'en' },
      mockGemini,
    );
    expect(proposal.graph.nodes).toHaveLength(3);
    expect(proposal.requiredCredentials[0]?.provider).toBe('github');
  });

  it('preserves array types in expressions, parses fenced JSON, maps arrayPath in Data Transform, and bulk appends 6-column rows', async () => {
    const fencedText =
      '```json\n' +
      JSON.stringify({
        records: [
          {
            Name: 'The Octocat',
            Project: 'Hello-World',
            'Role / Task': 'Merge pull request #6',
            Status: 'Completed',
            Priority: 'Medium',
            'Start Date': '2012-03-06',
          },
          {
            Name: 'Johnneylee',
            Project: 'Hello-World',
            'Role / Task': '=CMD("calc")',
            Status: 'Completed',
            Priority: 'Medium',
            'Start Date': '2011-09-14',
          },
        ],
      }) +
      '\n```';

    const jsonParser = getNodeExecutor('json_parser')!;
    const parsedRes = await jsonParser({
      node: {
        id: 'n4',
        type: 'json_parser',
        category: 'action',
        label: 'JSON Parser',
        position: { x: 0, y: 0 },
        config: { inputField: 'text', strictMode: true, onInvalidJson: 'fail' },
      },
      input: { text: fencedText },
      context: mockContext(),
    });

    const dataTransform = getNodeExecutor('data_transform')!;
    const transformedRes = await dataTransform({
      node: {
        id: 'n5',
        type: 'data_transform',
        category: 'action',
        label: 'Transform',
        position: { x: 0, y: 0 },
        config: {
          arrayPath: 'records',
          mappingsJson: '{}',
          selectFields: 'Name, Project, Role / Task, Status, Priority, Start Date',
        },
      },
      input: parsedRes.output,
      context: mockContext(),
    });

    expect(Array.isArray(transformedRes.output)).toBe(true);
    const resolved = resolveExpressionValue('{{input}}', {
      ...emptyScope,
      input: transformedRes.output,
    });
    expect(Array.isArray(resolved)).toBe(true);
    expect((resolved as unknown[]).length).toBe(2);

    let sentValues: unknown[][] = [];
    const mockSheetsFetch = (async (_url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { values: unknown[][] };
      sentValues = body.values;
      return new Response(
        JSON.stringify({ updates: { updatedRange: 'Bulk_Test!A2:F3', updatedRows: 2 } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const appendRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: '1TestSpreadsheetSample00000000000000000001',
        range: 'Bulk_Test!A:F',
        valuesJson: '{{input}}',
        valueInputOption: 'USER_ENTERED',
        escapeFormulaInjection: true,
      },
      { ...emptyScope, input: transformedRes.output },
      mockContext(),
      'ya29.mock-token',
      mockSheetsFetch,
    );

    expect((appendRes.output as { updatedRows: number }).updatedRows).toBe(2);
    expect(sentValues).toHaveLength(2);
    expect(sentValues[0]).toHaveLength(6);
    expect(sentValues[1]?.[2]).toBe("'=CMD(\"calc\")");
  });

  it('normalizes dates, handles empty datasets as no-op, enforces persistent SHA deduplication, and benchmarks 10/50/100 records', async () => {
    expect(normalizeDateToYyyyMmDd('2012-03-06T23:06:50Z')).toBe('2012-03-06');
    expect(normalizeDateToYyyyMmDd(40974)).toBe('2012-03-06');
    expect(normalizeDateToYyyyMmDd('40800')).toBe('2011-09-14');

    const ctx = { ...mockContext(), workspaceId };
    const noopRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'bench-sheet-1',
        range: 'Bench_Test!A:F',
        valuesJson: '{{input}}',
      },
      { ...emptyScope, input: [] },
      ctx,
      'ya29.mock-token',
    );
    expect((noopRes.output as { updatedRows: number; metrics: { inserted: number } }).updatedRows).toBe(0);
    expect((noopRes.output as { metrics: { fetched: number; inserted: number } }).metrics).toEqual({
      fetched: 0,
      processed: 0,
      inserted: 0,
      skipped: 0,
      failed: 0,
    });

    for (const count of [10, 50, 100]) {
      const sheetId = `bench-sheet-${count}-${Date.now()}`;
      const records = Array.from({ length: count }, (_, idx) => ({
        sha: `sha-${count}-${idx}`,
        Name: `Author ${idx}`,
        Project: 'Hello-World',
        'Role / Task': `Commit task ${idx}`,
        Status: 'Completed',
        Priority: 'Medium',
        'Start Date': '2026-11-28T10:00:00Z',
      }));

      let appendedRows: unknown[][] = [];
      const mockFetch = (async (url: string | URL, init?: RequestInit) => {
        if (init?.method === 'POST' && String(url).includes(':append')) {
          const body = JSON.parse(String(init.body)) as { values: unknown[][] };
          appendedRows = body.values;
          return new Response(
            JSON.stringify({ updates: { updatedRange: `Bench_Test!A2:F${count + 1}`, updatedRows: body.values.length } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            values: [['Name', 'Project', 'Role / Task', 'Status', 'Priority', 'Start Date'], ...appendedRows],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as typeof fetch;

      const memBefore = process.memoryUsage().heapUsed;
      const t0 = performance.now();
      const firstRun = await executeGoogleSheetsNode(
        'google_sheets_append_rows',
        {
          spreadsheetIdOrUrl: sheetId,
          range: 'Bench_Test!A:F',
          valuesJson: '{{input}}',
          dedupeKeyField: 'sha',
          columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
          valueInputOption: 'RAW',
        },
        { ...emptyScope, input: records },
        ctx,
        'ya29.mock-token',
        mockFetch,
      );
      const durationMs = performance.now() - t0;
      const memDeltaKb = Math.round((process.memoryUsage().heapUsed - memBefore) / 1024);
      console.log(`[perf] google_sheets_append_rows(${count} records): ${durationMs.toFixed(2)}ms, heapDelta=${memDeltaKb}KB`);

      expect(appendedRows).toHaveLength(count);
      expect(appendedRows[0]).toEqual(['Author 0', 'Hello-World', 'Commit task 0', 'Completed', 'Medium', '2026-11-28']);
      expect((firstRun.output as { metrics: { inserted: number; skipped: number } }).metrics.inserted).toBe(count);

      // Re-run with identical records -> persistent DeduplicationRecord prevents all duplicates
      const secondRun = await executeGoogleSheetsNode(
        'google_sheets_append_rows',
        {
          spreadsheetIdOrUrl: sheetId,
          range: 'Bench_Test!A:F',
          valuesJson: '{{input}}',
          dedupeKeyField: 'sha',
          columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
        },
        { ...emptyScope, input: records },
        ctx,
        'ya29.mock-token',
        mockFetch,
      );
      expect((secondRun.output as { metrics: { inserted: number; skipped: number } }).metrics).toEqual({
        fetched: count,
        processed: count,
        inserted: 0,
        skipped: count,
        failed: 0,
      });
    }
  });

  it('generates 1, 199, 500, 1000, and 10000 deterministic records in bounded batches respecting payload limits', async () => {
    const genExec = getNodeExecutor('data_generator')!;
    expect(genExec).toBeDefined();

    const fieldsJson = JSON.stringify([
      { name: 'id', type: 'sequential_id', prefix: 'REC-', start: 1 },
      { name: 'code', type: 'padded_number', prefix: 'DEV-', start: 1, pad: 4 },
      { name: 'Name', type: 'name', prefix: 'Developer', start: 1, pad: 3 },
      { name: 'Project', type: 'rotating', values: ['FlowForge', 'AI Core'] },
      { name: 'Status', type: 'static', value: 'Active' },
      { name: 'Start Date', type: 'date', startDate: '2025-01-01', stepDays: 1 },
    ]);

    for (const count of [1, 199, 500, 1000]) {
      const ctx = mockContext();
      const res = await genExec({
        node: {
          id: 'gen-1',
          type: 'data_generator',
          category: 'action',
          label: 'Generator',
          position: { x: 0, y: 0 },
          config: { recordCount: count, batchSize: 250, outputKey: 'records', fieldsJson },
        },
        input: {},
        context: ctx,
      });

      const out = res.output as { records: Array<Record<string, unknown>>; count: number };
      expect(out.count).toBe(count);
      expect(out.records).toHaveLength(count);
      expect(out.records[0]).toEqual({
        id: 'REC-1',
        code: 'DEV-0001',
        Name: 'Developer 001',
        Project: 'FlowForge',
        Status: 'Active',
        'Start Date': '2025-01-01',
      });
      if (count >= 199) {
        expect(out.records[198]).toEqual({
          id: 'REC-199',
          code: 'DEV-0199',
          Name: 'Developer 199',
          Project: 'FlowForge',
          Status: 'Active',
          'Start Date': '2025-07-18',
        });
      }
    }

    // 10,000 records with tight default maxPayloadBytes (512 KB) must respect limit
    const tightCtx = mockContext();
    await expect(
      genExec({
        node: {
          id: 'gen-10k-tight',
          type: 'data_generator',
          category: 'action',
          label: 'Generator 10K Tight',
          position: { x: 0, y: 0 },
          config: { recordCount: 10000, batchSize: 500, outputKey: 'records', fieldsJson },
        },
        input: {},
        context: tightCtx,
      }),
    ).rejects.toThrow(/maxPayloadBytes/i);

    // 10,000 records with raised maxPayloadBytes (4 MB) succeeds cleanly
    const largeCtx = mockContext();
    largeCtx.limits = { ...largeCtx.limits, maxPayloadBytes: 4 * 1024 * 1024 };
    const t0 = performance.now();
    const res10k = await genExec({
      node: {
        id: 'gen-10k',
        type: 'data_generator',
        category: 'action',
        label: 'Generator 10K',
        position: { x: 0, y: 0 },
        config: { recordCount: 10000, batchSize: 500, outputKey: 'records', fieldsJson },
      },
      input: {},
      context: largeCtx,
    });
    const elapsedMs = performance.now() - t0;
    console.log(`[perf] data_generator(10000 records): ${elapsedMs.toFixed(2)}ms`);

    const out10k = res10k.output as { records: Array<Record<string, unknown>>; count: number };
    expect(out10k.count).toBe(10000);
    expect(out10k.records).toHaveLength(10000);
    expect(out10k.records[9999]?.id).toBe('REC-10000');
  });

  it('enforces Assert / Validate Data checks and fails DAG execution on mandatory assertion violations', async () => {
    const assertExec = getNodeExecutor('assert_data')!;
    expect(assertExec).toBeDefined();

    // Passing case
    const passRes = await assertExec({
      node: {
        id: 'a1',
        type: 'assert_data',
        category: 'logic',
        label: 'Assert',
        position: { x: 0, y: 0 },
        config: {
          arrayPath: 'records',
          expectedCount: 2,
          requiredFields: 'id, Name',
          uniqueField: 'id',
          failOnViolation: true,
        },
      },
      input: { records: [{ id: '1', Name: 'Alice' }, { id: '2', Name: 'Bob' }] },
      context: mockContext(),
    });
    expect(passRes.metadata?.assertionPassed).toBe(true);

    // Duplicate uniqueField -> PermanentNodeError
    await expect(
      assertExec({
        node: {
          id: 'a2',
          type: 'assert_data',
          category: 'logic',
          label: 'Assert',
          position: { x: 0, y: 0 },
          config: {
            arrayPath: 'records',
            expectedCount: 2,
            requiredFields: 'id, Name',
            uniqueField: 'id',
            failOnViolation: true,
          },
        },
        input: { records: [{ id: '1', Name: 'Alice' }, { id: '1', Name: 'Bob' }] },
        context: mockContext(),
      }),
    ).rejects.toThrow(PermanentNodeError);

    // Full DAG execution fails when expectedCount (199) is not met (only 1 record provided)
    const dagRes = await executeWorkflowDag({
      executionId: 'exec-assert-fail',
      workflowId: 'wf-assert-fail',
      workspaceId: 'ws-assert-fail',
      triggerType: 'MANUAL',
      nodes: [
        {
          id: 'n1',
          type: 'data_generator',
          category: 'action',
          label: 'Generate 1',
          position: { x: 0, y: 0 },
          config: {
            recordCount: 1,
            batchSize: 10,
            outputKey: 'records',
            fieldsJson: JSON.stringify([{ name: 'Name', type: 'name', prefix: 'Dev', start: 1 }]),
          },
        },
        {
          id: 'n2',
          type: 'assert_data',
          category: 'logic',
          label: 'Assert 199',
          position: { x: 200, y: 0 },
          config: {
            arrayPath: 'records',
            expectedCount: 199,
            requiredFields: 'Name',
            uniqueField: 'Name',
            failOnViolation: true,
          },
        },
      ],
      edges: [{ id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' }],
      getCredential: async () => '',
    });
    expect(dagRes.status).toBe('FAILED');
    expect(dagRes.errorMessage).toContain('Expected exactly 199 records, got 1');
  });

  it('detects truncated Gemini responses and guides AI generator to use data_generator for bulk records', async () => {
    await expect(
      generateWorkflowWithAi(
        { prompt: 'Generate 199 records and write to Google Sheets', apiKey: 'test-key' },
        async () => ({
          text: '{"name":"Broken","nodes":[{"id":"n1"',
          model: 'gemini-2.5-flash',
          latencyMs: 50,
          usage: { candidatesTokenCount: 8192 },
          finishReason: 'MAX_TOKENS',
        }),
      ),
    ).rejects.toThrow(/truncated|MAX_TOKENS/i);

    let capturedSystemPrompt = '';
    const okProposal = await generateWorkflowWithAi(
      { prompt: 'Generate 199 records and save to Google Sheets', apiKey: 'test-key' },
      async (sys) => {
        capturedSystemPrompt = sys;
        return {
          text: JSON.stringify({
            name: 'Bulk Generator Flow',
            description: 'Uses data_generator and assert_data',
            detectedLanguage: 'en',
            nodes: [
              { id: 'n1', type: 'manual_trigger', label: 'Start', config: {}, explanation: 'Start' },
              {
                id: 'n2',
                type: 'data_generator',
                label: 'Generate 199',
                config: {
                  recordCount: 199,
                  batchSize: 100,
                  outputKey: 'records',
                  fieldsJson: JSON.stringify([{ name: 'Name', type: 'name', prefix: 'Dev', start: 1 }]),
                },
                explanation: 'Generate 199 records',
              },
              {
                id: 'n3',
                type: 'assert_data',
                label: 'Assert 199',
                config: { arrayPath: 'records', expectedCount: 199, requiredFields: 'Name', uniqueField: 'Name', failOnViolation: true },
                explanation: 'Validate count',
              },
            ],
            edges: [
              { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
              { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'out', targetHandle: 'in' },
            ],
            requiredCredentials: [],
            missingParameters: [],
            clarificationQuestions: [],
            warnings: [],
            assumptions: [],
            explanation: 'Generated bulk workflow',
            unsupportedRequests: [],
            changeSummary: [],
          }),
          model: 'gemini-2.5-flash',
          latencyMs: 40,
          usage: null,
          finishReason: 'STOP',
        };
      },
    );
    expect(capturedSystemPrompt).toContain('data_generator');
    expect(capturedSystemPrompt).toContain('assert_data');
    expect(okProposal.graph.nodes.some((n) => n.type === 'data_generator')).toBe(true);
  });

  it('supports first_empty_row (ignoring empty formatted rows), explicit_range, readback verification, and OAuth forceRefresh', async () => {
    const ctx = mockContext();
    const emptyScope: ExpressionScope = {
      input: {},
      nodes: {},
      execution: { id: 'exec-1', startedAt: new Date().toISOString(), workflowId: 'wf-1', triggerType: 'MANUAL' },
    };

    const records199 = Array.from({ length: 199 }, (_, i) => ({
      Name: `Developer ${String(i + 1).padStart(3, '0')}`,
      Project: 'FlowForge Core',
      'Role / Task': 'Backend API',
      Status: 'In Progress',
      Priority: 'High',
      'Start Date': '2025-01-01',
    }));

    // 1. Empty formatted table: header in row 1, cleared/empty formatted rows 2..206 -> writes A2:F200 (NOT A207:F405)
    let writtenUrl = '';
    let writtenMethod = '';
    let writtenRows: unknown[][] = [];
    const emptyFormattedMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PUT') {
        writtenUrl = decodeURIComponent(u);
        writtenMethod = init.method;
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        writtenRows = body.values;
        return new Response(
          JSON.stringify({ updatedRange: 'Bulk_Test!A2:F200', updatedRows: body.values.length }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes('A2%3AF200') || u.includes('A2:F200')) {
        return new Response(JSON.stringify({ values: writtenRows }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      // Initial read returns header row + 205 empty formatted rows
      return new Response(
        JSON.stringify({
          values: [
            ['Name', 'Project', 'Role / Task', 'Status', 'Priority', 'Start Date'],
            ...Array.from({ length: 205 }, () => ['', '', '', '', '', '']),
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const firstEmptyRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: `sheet-empty-fmt-${Date.now()}`,
        range: 'Bulk_Test!A:F',
        valuesJson: '{{input}}',
        insertionMode: 'first_empty_row',
        verifyWrite: true,
        dedupeKeyField: 'Name',
        columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
      },
      { ...emptyScope, input: records199 },
      ctx,
      'ya29.mock-token',
      emptyFormattedMock,
    );

    expect(writtenMethod).toBe('PUT');
    expect(writtenUrl).toContain('Bulk_Test!A2:F200');
    expect(writtenRows).toHaveLength(199);
    expect((firstEmptyRes.output as { updatedRange: string; verified: boolean; verifiedRowCount: number }).updatedRange).toBe(
      'Bulk_Test!A2:F200',
    );
    expect((firstEmptyRes.output as { verified: boolean }).verified).toBe(true);
    expect((firstEmptyRes.output as { verifiedRowCount: number }).verifiedRowCount).toBe(199);

    // 2. Populated table: header + 5 existing rows -> starts at A7:F11
    let populatedWriteUrl = '';
    const populatedMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PUT') {
        populatedWriteUrl = decodeURIComponent(u);
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        return new Response(
          JSON.stringify({ updatedRange: 'Bulk_Test!A7:F11', updatedRows: body.values.length }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes('A7%3AF11') || u.includes('A7:F11')) {
        return new Response(
          JSON.stringify({ values: Array.from({ length: 5 }, (_, i) => [`New ${i}`]) }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          values: [
            ['Name', 'Project', 'Role / Task', 'Status', 'Priority', 'Start Date'],
            ['Existing 1'],
            ['Existing 2'],
            ['Existing 3'],
            ['Existing 4'],
            ['Existing 5'],
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const popRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: `sheet-pop-${Date.now()}`,
        range: 'Bulk_Test!A:F',
        valuesJson: '{{input}}',
        insertionMode: 'first_empty_row',
        verifyWrite: true,
        columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
      },
      { ...emptyScope, input: records199.slice(0, 5) },
      ctx,
      'ya29.mock-token',
      populatedMock,
    );
    expect(populatedWriteUrl).toContain('Bulk_Test!A7:F11');
    expect((popRes.output as { updatedRows: number; verified: boolean }).updatedRows).toBe(5);
    expect((popRes.output as { verified: boolean }).verified).toBe(true);

    // 3. Explicit target-range mode + readback verification failure detection
    const badReadbackMock = (async (_url: string | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        return new Response(
          JSON.stringify({ updatedRange: 'Bulk_Test!A2:F6', updatedRows: 5 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      // Readback returns only 2 rows instead of 5 -> must fail verification
      return new Response(JSON.stringify({ values: [['r1'], ['r2']] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await expect(
      executeGoogleSheetsNode(
        'google_sheets_append_rows',
        {
          spreadsheetIdOrUrl: `sheet-explicit-${Date.now()}`,
          range: 'Bulk_Test!A2:F6',
          valuesJson: '{{input}}',
          insertionMode: 'explicit_range',
          verifyWrite: true,
          columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
        },
        { ...emptyScope, input: records199.slice(0, 5) },
        ctx,
        'ya29.mock-token',
        badReadbackMock,
      ),
    ).rejects.toThrow(/readback verification failed/i);
  });

  it('reconciles DeduplicationRecord with cleared live sheets, ignores dropdown placeholders, and handles batch/missing keys', async () => {
    const ctx = mockContext();
    ctx.workspaceId = workspaceId;
    const sheetId = `sheet-clear-dedupe-${Date.now()}`;
    const headerRow = ['Name', 'Project', 'Role / Task', 'Status', 'Priority', 'Start Date'];
    // Empty formatted / dropdown placeholder rows (Name is empty, dropdown defaults exist)
    const dropdownPlaceholders = Array.from({ length: 10 }, () => ['', '', '', 'In Progress', 'Medium', '']);
    let liveRows: unknown[][] = [headerRow, ...dropdownPlaceholders];

    const statefulSheetFetch = (async (url: string | URL, init?: RequestInit) => {
      const u = decodeURIComponent(String(url));
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        liveRows = [headerRow, ...body.values];
        return new Response(
          JSON.stringify({ updatedRange: `Bulk_Test!A2:F${body.values.length + 1}`, updatedRows: body.values.length }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes('A2:F200')) {
        return new Response(JSON.stringify({ values: liveRows.slice(1) }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ values: liveRows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const records199 = Array.from({ length: 199 }, (_, i) => ({
      Name: `Developer ${String(i + 1).padStart(3, '0')}`,
      Project: 'FlowForge Core',
      'Role / Task': 'Backend API',
      Status: 'In Progress',
      Priority: 'High',
      'Start Date': '2025-01-01',
    }));

    const baseConfig = {
      spreadsheetIdOrUrl: sheetId,
      range: 'Bulk_Test!A:F',
      valuesJson: '{{input}}',
      insertionMode: 'first_empty_row',
      verifyWrite: true,
      dedupeKeyField: 'Name',
      columnOrder: 'Name, Project, Role / Task, Status, Priority, Start Date',
    };

    // 1. Empty sheet (with dropdown placeholders) accepts all 199 records with dedupeKeyField: "Name"
    const run1 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      baseConfig,
      { ...emptyScope, input: records199 },
      ctx,
      'ya29.mock-token',
      statefulSheetFetch,
    );
    expect((run1.output as { metrics: { inserted: number; skipped: number }; verified: boolean }).metrics).toEqual({
      fetched: 199,
      processed: 199,
      inserted: 199,
      skipped: 0,
      failed: 0,
    });
    expect((run1.output as { verified: boolean; verifiedRowCount: number }).verified).toBe(true);
    expect((run1.output as { verifiedRowCount: number }).verifiedRowCount).toBe(199);

    // 2. Re-running on populated sheet skips all 199 existing records
    const run2 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      baseConfig,
      { ...emptyScope, input: records199 },
      ctx,
      'ya29.mock-token',
      statefulSheetFetch,
    );
    expect((run2.output as { metrics: { inserted: number; skipped: number }; skippedInSheet: number }).metrics).toEqual({
      fetched: 199,
      processed: 199,
      inserted: 0,
      skipped: 199,
      failed: 0,
    });
    expect((run2.output as { skippedInSheet: number }).skippedInSheet).toBe(199);

    // 3. Clearing the sheet (leaving headers + dropdown placeholders) allows all 199 records to be inserted again
    liveRows = [headerRow, ...dropdownPlaceholders];
    const run3 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      baseConfig,
      { ...emptyScope, input: records199 },
      ctx,
      'ya29.mock-token',
      statefulSheetFetch,
    );
    expect((run3.output as { metrics: { inserted: number; skipped: number }; verified: boolean }).metrics).toEqual({
      fetched: 199,
      processed: 199,
      inserted: 199,
      skipped: 0,
      failed: 0,
    });

    // 4. Batch with duplicate key within the same batch + missing key
    liveRows = [headerRow];
    const batchRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      baseConfig,
      {
        ...emptyScope,
        input: [
          { Name: 'Unique A', Project: 'P1', 'Role / Task': 'T1', Status: 'Open', Priority: 'High', 'Start Date': '2025-01-01' },
          { Name: 'Unique A', Project: 'P1', 'Role / Task': 'T1', Status: 'Open', Priority: 'High', 'Start Date': '2025-01-01' },
          { Name: '', Project: 'P2', 'Role / Task': 'T2', Status: 'Open', Priority: 'Low', 'Start Date': '2025-01-02' },
        ],
      },
      ctx,
      'ya29.mock-token',
      statefulSheetFetch,
    );
    expect((batchRes.output as { metrics: { inserted: number; skipped: number }; skippedInBatch: number; missingKeyCount: number }).metrics.inserted).toBe(2);
    expect((batchRes.output as { skippedInBatch: number }).skippedInBatch).toBe(1);
    expect((batchRes.output as { missingKeyCount: number }).missingKeyCount).toBe(1);
  });

  it('creates header row from columnOrder, avoids duplicate headers on rerun, generates batchUpdate formatting requests, and keeps append working if formatting fails', async () => {
    // 1. Formatting request generation unit checks
    expect(extractSheetName('Sheet2!A:C')).toBe('Sheet2');
    expect(extractSheetName("'My Sheet'!A1:C10")).toBe('My Sheet');
    expect(extractSheetName('A:C')).toBeNull();

    expect(inferColumnWidthPx('Title')).toBeGreaterThanOrEqual(320);
    expect(inferColumnWidthPx('Company')).toBeGreaterThanOrEqual(180);
    expect(inferColumnWidthPx('Company')).toBeLessThan(inferColumnWidthPx('Title'));
    expect(inferColumnWidthPx('Apply Link')).toBeGreaterThanOrEqual(340);

    const reqsNoFilter = buildGoogleSheetsFormattingRequests({
      sheetId: 42,
      headers: ['Title', 'Company', 'Apply Link'],
      endRowIndex: 5,
      hasBasicFilter: false,
    });
    expect(reqsNoFilter.some((r) => 'repeatCell' in r && (r.repeatCell as { cell?: { userEnteredFormat?: { textFormat?: { bold?: boolean } } } }).cell?.userEnteredFormat?.textFormat?.bold === true)).toBe(true);
    expect(reqsNoFilter.some((r) => 'updateSheetProperties' in r && (r.updateSheetProperties as { properties?: { gridProperties?: { frozenRowCount?: number } } }).properties?.gridProperties?.frozenRowCount === 1)).toBe(true);
    expect(reqsNoFilter.filter((r) => 'updateDimensionProperties' in r)).toHaveLength(3);
    expect(reqsNoFilter.some((r) => 'repeatCell' in r && (r.repeatCell as { cell?: { userEnteredFormat?: { wrapStrategy?: string; verticalAlignment?: string } } }).cell?.userEnteredFormat?.wrapStrategy === 'WRAP' && (r.repeatCell as { cell?: { userEnteredFormat?: { verticalAlignment?: string } } }).cell?.userEnteredFormat?.verticalAlignment === 'TOP')).toBe(true);
    expect(reqsNoFilter.some((r) => 'setBasicFilter' in r)).toBe(true);

    const reqsWithFilter = buildGoogleSheetsFormattingRequests({
      sheetId: 42,
      headers: ['Title', 'Company', 'Apply Link'],
      endRowIndex: 5,
      hasBasicFilter: true,
    });
    expect(reqsWithFilter.some((r) => 'setBasicFilter' in r)).toBe(false);

    // 2. End-to-end Sheet2 internship workflow: header creation on empty sheet + batchUpdate formatting + USER_ENTERED links + no duplicate header on rerun
    const sheet2Rows: unknown[][] = [];
    let hasFilter = false;
    const batchUpdateCalls: Array<{ requests: Array<Record<string, unknown>> }> = [];
    const appendUrls: string[] = [];

    const sheet2Mock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(
          JSON.stringify({
            sheets: [
              { properties: { sheetId: 0, title: 'Sheet1' } },
              {
                properties: { sheetId: 98765, title: 'Sheet2' },
                ...(hasFilter ? { basicFilter: { range: { sheetId: 98765 } } } : {}),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes(':batchUpdate') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { requests: Array<Record<string, unknown>> };
        batchUpdateCalls.push(body);
        if (body.requests.some((r) => 'setBasicFilter' in r)) {
          hasFilter = true;
        }
        return new Response(JSON.stringify({ spreadsheetId: 'intern-sheet-1', replies: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':append') && init?.method === 'POST') {
        appendUrls.push(u);
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        const startRow = sheet2Rows.length + 1;
        sheet2Rows.push(...body.values);
        const endRow = sheet2Rows.length;
        return new Response(
          JSON.stringify({
            updates: {
              updatedRange: `Sheet2!A${startRow}:C${endRow}`,
              updatedRows: body.values.length,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ values: sheet2Rows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const internships = [
      {
        Title: 'Software Engineering Intern',
        Company: 'Acme Corp',
        'Apply Link': 'https://acme.example.com/jobs/123',
      },
      {
        Title: 'AI/ML Summer Intern',
        Company: 'FlowForge Labs',
        'Apply Link': 'https://flowforge.example.com/careers/456',
      },
    ];

    const run1 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'intern-sheet-1',
        range: 'Sheet2!A:C',
        valuesJson: '{{input}}',
        valueInputOption: 'USER_ENTERED',
        columnOrder: 'Title, Company, Apply Link',
        dedupeKeyField: 'Apply Link',
      },
      { ...emptyScope, input: internships },
      mockContext(),
      'ya29.mock-token',
      sheet2Mock,
    );

    expect(appendUrls[0]).toContain('valueInputOption=USER_ENTERED');
    expect(sheet2Rows[0]).toEqual(['Title', 'Company', 'Apply Link']);
    expect(sheet2Rows).toHaveLength(3);
    expect((run1.output as { formattingApplied: boolean }).formattingApplied).toBe(true);
    expect(batchUpdateCalls).toHaveLength(1);
    expect(
      batchUpdateCalls[0]!.requests.some(
        (r) =>
          'updateSheetProperties' in r &&
          (r.updateSheetProperties as { properties?: { sheetId?: number } }).properties?.sheetId === 98765,
      ),
    ).toBe(true);
    expect(batchUpdateCalls[0]!.requests.some((r) => 'setBasicFilter' in r)).toBe(true);

    // Rerun with a new internship -> header must NOT be duplicated, and basicFilter must NOT be re-added
    const run2 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'intern-sheet-1',
        range: 'Sheet2!A:C',
        valuesJson: '{{input}}',
        valueInputOption: 'USER_ENTERED',
        columnOrder: 'Title, Company, Apply Link',
        dedupeKeyField: 'Apply Link',
      },
      {
        ...emptyScope,
        input: [
          ...internships,
          {
            Title: 'Backend Intern',
            Company: 'Beta Inc',
            'Apply Link': 'https://beta.example.com/apply/789',
          },
        ],
      },
      mockContext(),
      'ya29.mock-token',
      sheet2Mock,
    );

    expect(sheet2Rows.filter((r) => r[0] === 'Title')).toHaveLength(1);
    expect(sheet2Rows).toHaveLength(4);
    expect((run2.output as { metrics: { inserted: number; skipped: number } }).metrics).toEqual({
      fetched: 3,
      processed: 3,
      inserted: 1,
      skipped: 2,
      failed: 0,
    });
    expect(batchUpdateCalls).toHaveLength(2);
    expect(batchUpdateCalls[1]!.requests.some((r) => 'setBasicFilter' in r)).toBe(false);

    // 3. Formatting failure still succeeds append and reports warning clearly in logs
    const failingFormatMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(
          JSON.stringify({ sheets: [{ properties: { sheetId: 98765, title: 'Sheet2' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes(':batchUpdate') && init?.method === 'POST') {
        return new Response(JSON.stringify({ error: { message: 'Mock batchUpdate permission denied' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':append') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ updates: { updatedRange: 'Sheet2!A1:C2', updatedRows: 2 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ values: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const failFmtRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'intern-sheet-1',
        range: 'Sheet2!A:C',
        valuesJson: '{{input}}',
        columnOrder: 'Title, Company, Apply Link',
      },
      { ...emptyScope, input: [internships[0]] },
      mockContext(),
      'ya29.mock-token',
      failingFormatMock,
    );

    expect((failFmtRes.output as { updatedRows: number; formattingApplied: boolean; formattingError?: string }).updatedRows).toBe(2);
    expect((failFmtRes.output as { formattingApplied: boolean }).formattingApplied).toBe(false);
    expect((failFmtRes.output as { formattingError?: string }).formattingError).toContain('403');
    expect(failFmtRes.logs.some((l) => l.level === 'warn' && l.message.includes('Rows were written') && l.message.includes('formatting failed'))).toBe(true);
  });

  it('prevents duplicate headers even with alias names, dedupes via alias/full-row fallback on repeated runs, and resets data rows to white readable style', async () => {
    // Seed tab "GitHub Issues" with an existing header using "link" instead of "html_url" + 1 existing issue row
    const tabRows: unknown[][] = [
      ['title', 'state', 'created_at', 'link'],
      ['Existing Bug', 'open', '2026-12-28T10:00:00Z', 'https://github.com/octocat/sample-repo/issues/1'],
    ];
    const batchUpdates: Array<{ requests: Array<Record<string, unknown>> }> = [];
    let appendCalls = 0;

    const githubTabMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(
          JSON.stringify({
            sheets: [{ properties: { sheetId: 321, title: 'GitHub Issues' }, basicFilter: { range: { sheetId: 321 } } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (u.includes(':batchUpdate') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { requests: Array<Record<string, unknown>> };
        batchUpdates.push(body);
        return new Response(JSON.stringify({ replies: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':append') && init?.method === 'POST') {
        appendCalls++;
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        const startRow = tabRows.length + 1;
        tabRows.push(...body.values);
        return new Response(
          JSON.stringify({
            updates: {
              updatedRange: `'GitHub Issues'!A${startRow}:D${tabRows.length}`,
              updatedRows: body.values.length,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ values: tabRows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const issuesPayload = {
      issues: [
        {
          number: 1,
          title: 'Existing Bug',
          state: 'open',
          created_at: '2026-12-28T10:00:00Z',
          html_url: 'https://github.com/octocat/sample-repo/issues/1',
        },
        {
          number: 2,
          title: 'New Feature Request',
          state: 'open',
          created_at: '2026-12-29T10:00:00Z',
          html_url: 'https://github.com/octocat/sample-repo/issues/2',
        },
      ],
    };

    // Run 1: existing header ("link") must NOT be duplicated, issue #1 must be deduped via alias (html_url == link), only issue #2 appended
    const run1 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'gh-issues-sheet',
        range: "'GitHub Issues'!A:D",
        valuesJson: '{{input}}',
        columnOrder: 'title, state, created_at, html_url',
        dedupeKeyField: 'html_url',
      },
      { ...emptyScope, input: issuesPayload },
      mockContext(),
      'ya29.mock-token',
      githubTabMock,
    );

    expect(appendCalls).toBe(1);
    expect(tabRows).toHaveLength(3); // 1 header + 2 issues (no duplicate header, no duplicate issue #1)
    expect(tabRows[0]).toEqual(['title', 'state', 'created_at', 'link']);
    expect(tabRows[2]).toEqual([
      'New Feature Request',
      'open',
      '2026-12-29T10:00:00Z',
      'https://github.com/octocat/sample-repo/issues/2',
    ]);
    expect((run1.output as { metrics: { inserted: number; skipped: number } }).metrics).toEqual({
      fetched: 2,
      processed: 2,
      inserted: 1,
      skipped: 1,
      failed: 0,
    });

    // Verify formatting: header style (dark fill + bold white text) ONLY on row 0..1; data rows (1..end) reset to white background + non-bold dark text
    expect(batchUpdates).toHaveLength(1);
    const repeatCells = batchUpdates[0]!.requests.filter((r) => 'repeatCell' in r) as Array<{
      repeatCell: {
        range: { startRowIndex: number; endRowIndex: number };
        cell: {
          userEnteredFormat: {
            backgroundColor?: { red: number; green: number; blue: number };
            textFormat?: { bold?: boolean };
          };
        };
      };
    }>;
    const headerFmt = repeatCells.find((r) => r.repeatCell.range.startRowIndex === 0);
    const dataFmt = repeatCells.find((r) => r.repeatCell.range.startRowIndex === 1);
    expect(headerFmt?.repeatCell.range.endRowIndex).toBe(1);
    expect(headerFmt?.repeatCell.cell.userEnteredFormat.textFormat?.bold).toBe(true);
    expect(dataFmt?.repeatCell.range.startRowIndex).toBe(1);
    expect(dataFmt?.repeatCell.range.endRowIndex).toBeGreaterThanOrEqual(3);
    expect(dataFmt?.repeatCell.cell.userEnteredFormat.backgroundColor).toEqual({ red: 1, green: 1, blue: 1 });
    expect(dataFmt?.repeatCell.cell.userEnteredFormat.textFormat?.bold).toBe(false);

    // Run 2 with identical payload -> adds ZERO new rows and still repairs formatting
    const run2 = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'gh-issues-sheet',
        range: "'GitHub Issues'!A:D",
        valuesJson: '{{input}}',
        columnOrder: 'title, state, created_at, html_url',
        dedupeKeyField: 'html_url',
      },
      { ...emptyScope, input: issuesPayload },
      mockContext(),
      'ya29.mock-token',
      githubTabMock,
    );

    expect(appendCalls).toBe(1); // zero new append calls
    expect(tabRows).toHaveLength(3);
    expect((run2.output as { metrics: { inserted: number; skipped: number } }).metrics).toEqual({
      fetched: 2,
      processed: 2,
      inserted: 0,
      skipped: 2,
      failed: 0,
    });
    expect(batchUpdates).toHaveLength(2); // formatting repair still ran on existing rows

    // Test full-row fallback when dedupe key column is empty/missing in existing sheet rows
    const noKeyTabRows: unknown[][] = [
      ['title', 'state', 'created_at', 'html_url'],
      ['Existing Bug', 'open', '2026-12-28T10:00:00Z', ''],
    ];
    let noKeyAppends = 0;
    const noKeyMock = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('fields=sheets')) {
        return new Response(JSON.stringify({ sheets: [{ properties: { sheetId: 322, title: 'GitHub Issues' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (u.includes(':append') && init?.method === 'POST') {
        noKeyAppends++;
        const body = JSON.parse(String(init.body)) as { values: unknown[][] };
        noKeyTabRows.push(...body.values);
        return new Response(JSON.stringify({ updates: { updatedRange: "'GitHub Issues'!A3:D3", updatedRows: body.values.length } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ values: noKeyTabRows }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const noKeyRes = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      {
        spreadsheetIdOrUrl: 'gh-no-key-sheet',
        range: "'GitHub Issues'!A:D",
        valuesJson: '{{input}}',
        columnOrder: 'title, state, created_at, html_url',
        dedupeKeyField: 'html_url',
      },
      {
        ...emptyScope,
        input: [
          { title: 'Existing Bug', state: 'open', created_at: '2026-12-28T10:00:00Z', html_url: '' },
        ],
      },
      mockContext(),
      'ya29.mock-token',
      noKeyMock,
    );
    expect(noKeyAppends).toBe(0);
    expect((noKeyRes.output as { metrics: { inserted: number; skipped: number } }).metrics.skipped).toBe(1);
  });
});

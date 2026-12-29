import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { encryptSecret, prisma } from '@flowforge/database';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { generateWorkflowWithAi, type GeminiCaller } from './ai/workflow-generator.js';
import { executeGithubNode } from './integrations/providers/github.js';
import { executeGoogleSheetsNode } from './integrations/providers/google-sheets.js';
import type { NodeExecutionContext } from './engine/types.js';

const env = loadEnv();

describe('Public Launch Smoke Test: New Signup -> Connect Own Credentials -> Generate & Run GitHub Issues to Sheets', () => {
  let server: Server;
  let baseUrl = '';
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    const app = createApp(env);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    for (const uid of createdUserIds) {
      const memberships = await prisma.workspaceMember.findMany({
        where: { userId: uid },
        select: { workspaceId: true },
      });
      for (const m of memberships) {
        await prisma.workspace.delete({ where: { id: m.workspaceId } }).catch(() => {});
      }
      await prisma.user.delete({ where: { id: uid } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('completes full new-user onboarding, credential isolation, AI generation, and formatted Sheet output', async () => {
    // 1. Health endpoints respond cleanly
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);

    // 2. Register User A -> gets personal workspace
    const userAEmail = `launch-a-${Date.now()}@flowforge.local`;
    const regARes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Launch User A',
        email: userAEmail,
        password: 'StrongLaunchPassword123!',
      }),
    });
    expect(regARes.status).toBe(201);
    const regABody = (await regARes.json()) as {
      user: { id: string };
      token: string;
      workspace: { id: string };
    };
    createdUserIds.push(regABody.user.id);
    const wsA = regABody.workspace.id;
    const tokenA = regABody.token;

    // Register User B -> must be isolated from User A's workspace & credentials
    const regBRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Launch User B',
        email: `launch-b-${Date.now()}@flowforge.local`,
        password: 'StrongLaunchPassword123!',
      }),
    });
    expect(regBRes.status).toBe(201);
    const regBBody = (await regBRes.json()) as { user: { id: string }; token: string };
    createdUserIds.push(regBBody.user.id);

    // 3. User A connects their own GitHub credential via API (stored AES-256-GCM encrypted; plaintext never returned)
    const ghCredRes = await fetch(`${baseUrl}/api/v1/workspaces/${wsA}/credentials`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'My GitHub Account',
        provider: 'github',
        authType: 'personal_access_token',
        secret: 'ghp_user_a_secret_token_value',
      }),
    });
    expect(ghCredRes.status).toBe(201);
    const ghCredBody = (await ghCredRes.json()) as { credential: { id: string; maskedPreview: string } };
    expect(JSON.stringify(ghCredBody)).not.toContain('ghp_user_a_secret_token_value');

    // User A connects their own Google Sheets OAuth credential in workspace A
    const encSheets = encryptSecret(
      JSON.stringify({ accessToken: 'ya29.user_a_sheets', refreshToken: '1//refresh_a' }),
      env.ENCRYPTION_KEY,
    );
    const sheetsCred = await prisma.credential.create({
      data: {
        workspaceId: wsA,
        createdById: regABody.user.id,
        name: 'My Google Sheets',
        provider: 'google_sheets',
        authType: 'oauth2',
        encryptedData: encSheets.encryptedData,
        iv: encSheets.iv,
        authTag: encSheets.authTag,
        maskedPreview: 'ya29...eets',
        healthStatus: 'HEALTHY',
        scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        accountEmail: userAEmail,
      },
    });

    // User B cannot list User A's credentials (workspace isolation)
    const crossList = await fetch(`${baseUrl}/api/v1/workspaces/${wsA}/credentials`, {
      headers: { Authorization: `Bearer ${regBBody.token}` },
    });
    expect(crossList.status).toBe(403);

    // 4. Generate GitHub-issues-to-Sheets workflow with User A's workspace defaults
    const generatorCaller: GeminiCaller = async () => ({
      text: JSON.stringify({
        name: 'GitHub Issues to Sheets',
        description: 'Fetches open GitHub issues and appends formatted rows.',
        detectedLanguage: 'en',
        explanation: 'Lists open issues and saves title, state, created_at, and html_url.',
        nodes: [
          {
            id: 'n1',
            type: 'manual_trigger',
            label: 'Manual Trigger',
            position: { x: 0, y: 0 },
            config: { sampleInputJson: '{}' },
            explanation: 'Starts workflow',
          },
          {
            id: 'n2',
            type: 'github_list_issues',
            label: 'Fetch GitHub Issues',
            position: { x: 240, y: 0 },
            config: { owner: 'octocat', repo: 'sample-repo', state: 'open' },
            explanation: 'Reads open GitHub issues',
          },
          {
            id: 'n3',
            type: 'google_sheets_append_rows',
            label: 'Append to GitHub Issues',
            position: { x: 480, y: 0 },
            config: {
              spreadsheetIdOrUrl: 'user-a-sheet-1',
              range: 'GitHub Issues!A:D',
              valuesJson: '{{input}}',
              valueInputOption: 'USER_ENTERED',
              columnOrder: 'title, state, created_at, html_url',
              dedupeKeyField: 'html_url',
            },
            explanation: 'Saves formatted rows to GitHub Issues tab',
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
        unsupportedRequests: [],
      }),
      model: 'gemini-2.5-flash',
      latencyMs: 30,
      usage: null,
    });

    const proposal = await generateWorkflowWithAi(
      {
        prompt: 'Fetch open GitHub issues from octocat/sample-repo and save to GitHub Issues tab',
        apiKey: 'test-key',
        workspaceDefaults: {
          connectedCredentials: [
            { id: ghCredBody.credential.id, provider: 'github', accountEmail: null },
            { id: sheetsCred.id, provider: 'google_sheets', accountEmail: userAEmail },
          ],
        },
      },
      generatorCaller,
    );

    const n2 = proposal.graph.nodes.find((n) => n.id === 'n2')!;
    const n3 = proposal.graph.nodes.find((n) => n.id === 'n3')!;
    expect(n2.credentialId).toBe(ghCredBody.credential.id);
    expect(n3.credentialId).toBe(sheetsCred.id);
    expect(n3.config.range).toBe("'GitHub Issues'!A:D");

    // 5. Save approved draft via API
    const saveRes = await fetch(`${baseUrl}/api/v1/workspaces/${wsA}/ai/approve-draft`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ graph: proposal.graph }),
    });
    expect(saveRes.status).toBe(201);

    // 6. Execute nodes end-to-end with zero manual debugging
    const ctx: NodeExecutionContext = {
      executionId: 'exec-launch-smoke',
      workflowId: 'wf-launch-smoke',
      workspaceId: wsA,
      triggerType: 'manual',
      nodeId: 'n2',
      nodeOutputs: {},
    };

    const ghOut = await executeGithubNode(
      'github_list_issues',
      n2.config,
      { trigger: {}, input: {}, nodes: {} },
      ctx,
      'ghp_user_a_secret_token_value',
      (async () =>
        new Response(
          JSON.stringify([
            {
              id: 1,
              number: 99,
              title: 'Public launch checklist',
              state: 'open',
              user: { login: 'octocat' },
              created_at: '2026-12-29T15:00:00Z',
              html_url: 'https://github.com/octocat/sample-repo/issues/99',
              labels: [],
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch,
    );

    let tabCreated = false;
    let formatted = false;
    let writtenRows: unknown[][] = [];
    const sheetsOut = await executeGoogleSheetsNode(
      'google_sheets_append_rows',
      n3.config,
      { trigger: {}, input: ghOut.output, nodes: { n2: ghOut.output } },
      ctx,
      'ya29.user_a_sheets',
      (async (url: string | URL, init?: RequestInit) => {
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
              JSON.stringify({ replies: [{ addSheet: { properties: { sheetId: 888, title: 'GitHub Issues' } } }] }),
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
      }) as typeof fetch,
    );

    expect(tabCreated).toBe(true);
    expect(formatted).toBe(true);
    expect((sheetsOut.output as { formattingApplied: boolean }).formattingApplied).toBe(true);
    expect(writtenRows[0]).toEqual(['title', 'state', 'created_at', 'html_url']);
    expect(writtenRows[1]).toEqual([
      'Public launch checklist',
      'open',
      '2026-12-29T15:00:00Z',
      'https://github.com/octocat/sample-repo/issues/99',
    ]);
  });
});

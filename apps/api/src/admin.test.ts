import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { encryptSecret, prisma, WorkflowStatus } from '@flowforge/database';
import { createApp } from './app.js';
import { isTextCapableGeminiModel } from './ai/gemini-client.js';
import { validatePromptClarity } from './ai/workflow-generator.js';
import { clearActivityThrottleForTest } from './services/user-activity.js';
import { diagnoseWorkflow } from './services/workflow-doctor.js';

dotenv.config({ path: '../../.env' });

describe('FlowForge Admin API, Login/Activity Tracking & Defect Fixes', () => {
  const testRunId = Date.now().toString(36);
  const authSecret =
    process.env.AUTH_SECRET ?? 'test_auth_secret_at_least_32_characters_long';
  const encryptionKey =
    process.env.ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const adminSecret = 'super_secret_admin_api_key_for_testing_123456';

  let server: Server;
  let baseUrl: string;
  let unconfiguredServer: Server;
  let unconfiguredUrl: string;

  const aliceEmail = `admin-alice-${testRunId}@gmail.com`;
  const bobEmail = `admin-bob-${testRunId}@gmail.com`;
  const testUserEmail = `=cmd-${testRunId}@example.com`;
  const dormantActiveEmail = `dormant-active-${testRunId}@gmail.com`;
  let aliceId = '';
  let bobId = '';
  let testUserId = '';
  let aliceWorkspaceId = '';

  beforeAll(async () => {
    clearActivityThrottleForTest();
    const app = createApp({
      NODE_ENV: 'test',
      API_PORT: 0,
      CORS_ORIGIN: 'http://localhost:3002',
      LOG_LEVEL: 'error',
      AUTH_SECRET: authSecret,
      ENCRYPTION_KEY: encryptionKey,
      ADMIN_API_SECRET: adminSecret,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });

    const unconfiguredApp = createApp({
      NODE_ENV: 'test',
      API_PORT: 0,
      CORS_ORIGIN: 'http://localhost:3002',
      LOG_LEVEL: 'error',
      AUTH_SECRET: authSecret,
      ENCRYPTION_KEY: encryptionKey,
    });

    await new Promise<void>((resolve) => {
      unconfiguredServer = unconfiguredApp.listen(0, () => {
        const address = unconfiguredServer.address() as AddressInfo;
        unconfiguredUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    const emails = [aliceEmail, bobEmail, testUserEmail, dormantActiveEmail];
    await prisma.auditLog.deleteMany({
      where: { resourceType: 'admin_api' },
    });
    await prisma.workspace.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({
      where: { email: { in: emails } },
    });
    await prisma.$disconnect();

    await Promise.all([
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
      new Promise<void>((resolve, reject) => {
        unconfiguredServer.close((err) => (err ? reject(err) : resolve()));
      }),
    ]);
  });

  it('rejects requests without ADMIN_API_SECRET (401) or when unconfigured (404)', async () => {
    const noSecretRes = await fetch(`${baseUrl}/api/v1/admin/stats`);
    expect(noSecretRes.status).toBe(401);

    const wrongSecretRes = await fetch(`${baseUrl}/api/v1/admin/users`, {
      headers: { 'x-admin-secret': 'wrong_secret_value_1234567890' },
    });
    expect(wrongSecretRes.status).toBe(401);

    const unconfiguredRes = await fetch(`${unconfiguredUrl}/api/v1/admin/stats`, {
      headers: { 'x-admin-secret': adminSecret },
    });
    expect(unconfiguredRes.status).toBe(404);
  });

  it('filters out preview/codename Gemini models and rejects nonsense prompts cleanly', () => {
    expect(isTextCapableGeminiModel('gemini-3.5-flash-lite')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.5-flash')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.5-flash-lite')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.5-pro')).toBe(true);
    expect(isTextCapableGeminiModel('gemini-2.0-flash')).toBe(true);

    expect(isTextCapableGeminiModel('gemini-4-pro')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-omni-1.0')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-helium')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-carbon')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-hydrogen')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-neon')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-argon')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-2.5-pro-preview-03-25')).toBe(false);
    expect(isTextCapableGeminiModel('gemini-2.0-flash-exp')).toBe(false);

    expect(() => validatePromptClarity('blorp xzqv qwrty', true)).toThrow(
      /Could not understand that request as an automation/,
    );
    expect(() => validatePromptClarity('hi', true)).toThrow(
      /Could not understand that request as an automation/,
    );
  });

  it('tracks login, throttled lastActiveAt + truncated/hashed IP, and auto-binds credentials with accurate usage counts', async () => {
    const password = 'StrongPassword123!';
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice AdminTest',
        email: aliceEmail,
        password,
        timezone: 'Asia/Kolkata',
        attribution: {
          source: 'github',
          referrer: 'github.com',
          utmSource: 'github',
          utmMedium: 'readme',
        },
      }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as {
      user: { id: string };
      workspace: { id: string };
      token: string;
    };
    aliceId = regBody.user.id;
    aliceWorkspaceId = regBody.workspace.id;

    // Login with device headers & raw IP (must only store truncated /24 + HMAC hash)
    const login1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'accept-language': 'en-US,en;q=0.9',
        'x-forwarded-for': '203.0.113.42',
        'x-vercel-ip-city': 'Bengaluru',
        'x-vercel-ip-country': 'IN',
      },
      body: JSON.stringify({ email: aliceEmail, password }),
    });
    expect(login1.status).toBe(200);
    const login1Body = (await login1.json()) as {
      user: { loginCount: number; lastLoginProvider: string; lastLoginAt: string; lastActiveAt: string };
      token: string;
    };
    expect(login1Body.user.loginCount).toBe(1);
    expect(login1Body.user.lastLoginProvider).toBe('email');
    expect(login1Body.user.lastLoginAt).toBeTruthy();
    expect(login1Body.user.lastActiveAt).toBeTruthy();

    // Verify existing session with null lastLoginAt backfills lastLoginAt/lastActiveAt (throttled)
    const reg2 = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Dormant Active User',
        email: dormantActiveEmail,
        password,
      }),
    });
    const reg2Body = (await reg2.json()) as { user: { id: string }; token: string };
    const meRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: {
        Authorization: `Bearer ${reg2Body.token}`,
        'x-track-activity': 'true',
        'x-client-ip': '198.51.100.99',
        'x-client-user-agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      },
    });
    expect(meRes.status).toBe(200);
    await new Promise((r) => setTimeout(r, 80));
    const dormantDb = await prisma.user.findUnique({ where: { id: reg2Body.user.id } });
    expect(dormantDb?.lastLoginAt).not.toBeNull();
    expect(dormantDb?.lastActiveAt).not.toBeNull();
    expect(dormantDb?.loginCount).toBe(1);

    // Create a healthy GitHub credential and save an unbound GitHub workflow draft -> auto-binds!
    const enc = encryptSecret('ghp_secret_oauth_token_do_not_leak', encryptionKey);
    const ghCred = await prisma.credential.create({
      data: {
        workspaceId: aliceWorkspaceId,
        createdById: aliceId,
        name: 'Alice GitHub',
        provider: 'github',
        authType: 'oauth2',
        encryptedData: enc.encryptedData,
        iv: enc.iv,
        authTag: enc.authTag,
        maskedPreview: 'ghp_...leak',
        healthStatus: 'HEALTHY',
      },
    });

    const createWfRes = await fetch(`${baseUrl}/api/v1/workspaces/${aliceWorkspaceId}/workflows`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${regBody.token}`,
      },
      body: JSON.stringify({
        name: 'Unbound GitHub Flow',
        graphJson: {
          name: 'Unbound GitHub Flow',
          nodes: [
            {
              id: 't1',
              type: 'manual_trigger',
              category: 'trigger',
              label: 'Manual Start',
              position: { x: 0, y: 0 },
              config: {},
            },
            {
              id: 'g1',
              type: 'github_list_issues',
              category: 'action',
              label: 'Fetch Issues',
              position: { x: 240, y: 0 },
              config: { owner: 'octocat', repo: 'hello-world', state: 'open' },
            },
          ],
          edges: [{ id: 'e1', source: 't1', target: 'g1', sourceHandle: 'out', targetHandle: 'in' }],
        },
      }),
    });
    expect(createWfRes.status).toBe(201);
    const createdWf = (await createWfRes.json()) as {
      workflow: { id: string; draftGraphJson: { nodes: Array<{ id: string; credentialId?: string }> } };
    };
    const boundNode = createdWf.workflow.draftGraphJson.nodes.find((n) => n.id === 'g1');
    expect(boundNode?.credentialId).toBe(ghCred.id);

    // Credentials endpoint must report workflowsUsingCount = 1 (not 0!)
    const credsListRes = await fetch(`${baseUrl}/api/v1/workspaces/${aliceWorkspaceId}/credentials`, {
      headers: { Authorization: `Bearer ${regBody.token}` },
    });
    expect(credsListRes.status).toBe(200);
    const credsList = (await credsListRes.json()) as {
      credentials: Array<{ id: string; workflowsUsingCount: number }>;
    };
    expect(credsList.credentials.find((c) => c.id === ghCred.id)?.workflowsUsingCount).toBe(1);

    // Doctor must provide credentialFix options when a node is missing credential
    const diagReport = diagnoseWorkflow({
      workflowName: 'Doctor Fix Test',
      credentials: [
        {
          id: ghCred.id,
          name: ghCred.name,
          provider: 'github',
          healthStatus: 'HEALTHY',
          lastError: null,
          tokenExpiresAt: null,
        },
      ],
      graph: {
        name: 'Doctor Fix Test',
        nodes: [
          {
            id: 't1',
            type: 'manual_trigger',
            category: 'trigger',
            label: 'Start',
            position: { x: 0, y: 0 },
            config: {},
          },
          {
            id: 'g1',
            type: 'github_list_issues',
            category: 'action',
            label: 'GitHub',
            position: { x: 200, y: 0 },
            config: { owner: 'octocat', repo: 'hello-world', state: 'open' },
          },
        ],
        edges: [{ id: 'e1', source: 't1', target: 'g1' }],
      },
    });
    const missingCredFinding = diagReport.findings.find((f) => f.code === 'MISSING_CREDENTIAL');
    expect(missingCredFinding?.autoFixAvailable).toBe(true);
    expect(missingCredFinding?.credentialFix?.options[0]?.id).toBe(ghCred.id);
  });

  it('returns expanded user detail sections, filters, CSV export, and deletes flagged test users safely', async () => {
    // Seed workflow, execution, AI usage for Alice
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: aliceWorkspaceId,
        createdById: aliceId,
        name: `Detail Flow ${testRunId}`,
        status: WorkflowStatus.ACTIVE,
        draftGraphJson: {
          name: `Detail Flow ${testRunId}`,
          nodes: [
            {
              id: 'n1',
              type: 'schedule_trigger',
              category: 'trigger',
              label: 'Daily',
              position: { x: 0, y: 0 },
              config: { secretParam: 'DO_NOT_LEAK_WORKFLOW_BODY', cron: '0 8 * * *' },
            },
          ],
          edges: [],
        },
      },
    });
    const wfVer = await prisma.workflowVersion.create({
      data: {
        workflowId: wf.id,
        version: 1,
        createdById: aliceId,
        graphJson: {
          name: `Detail Flow ${testRunId}`,
          nodes: [{ id: 'n1', type: 'schedule_trigger', config: { secretParam: 'DO_NOT_LEAK_WORKFLOW_BODY' } }],
          edges: [],
        },
      },
    });
    const exec = await prisma.execution.create({
      data: {
        workspaceId: aliceWorkspaceId,
        workflowId: wf.id,
        workflowVersionId: wfVer.id,
        triggeredById: aliceId,
        status: 'SUCCESS',
        isSimulation: false,
        durationMs: 420,
      },
    });
    await prisma.nodeExecution.create({
      data: {
        executionId: exec.id,
        nodeKey: 'n1',
        nodeType: 'ai_text_processor',
        status: 'SUCCESS',
        outputJson: {
          model: 'gemini-3.5-flash-lite',
          text: 'PRIVATE_OUTPUT_TEXT',
          usageMetadata: {
            promptTokenCount: 1000,
            candidatesTokenCount: 500,
            totalTokenCount: 1500,
          },
        },
      },
    });
    await prisma.auditLog.create({
      data: {
        workspaceId: aliceWorkspaceId,
        userId: aliceId,
        action: 'ai.workflow.generate',
        resourceType: 'workflow_proposal',
        details: {
          model: 'gemini-3.5-flash-lite',
          keySource: 'default_server',
          usage: {
            promptTokenCount: 2000,
            candidatesTokenCount: 1000,
            totalTokenCount: 3000,
          },
        },
      },
    });

    const bob = await prisma.user.create({
      data: {
        email: bobEmail,
        name: 'Bob GoogleUser',
        lastLoginProvider: 'google',
        lastLoginAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
        lastActiveAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
        loginCount: 5,
        accounts: {
          create: {
            type: 'oauth',
            provider: 'google',
            providerAccountId: `g-${testRunId}`,
            access_token: 'ya29.OAUTH_ACCESS_TOKEN_MUST_NOT_LEAK',
            refresh_token: '1//OAUTH_REFRESH_TOKEN_MUST_NOT_LEAK',
          },
        },
      },
    });
    bobId = bob.id;

    const testUser = await prisma.user.create({
      data: {
        email: testUserEmail,
        name: '+SUM(1,1)',
        lastLoginProvider: 'github',
        isTestAccount: true,
      },
    });
    testUserId = testUser.id;

    // 1. User detail for Alice includes all expanded sections and ZERO raw IP/secrets
    const detailRes = await fetch(`${baseUrl}/api/v1/admin/users/${aliceId}`, {
      headers: { 'x-admin-secret': adminSecret, 'x-admin-actor': 'rohit@example.com' },
    });
    expect(detailRes.status).toBe(200);
    const detailText = await detailRes.text();
    expect(detailText).not.toContain('203.0.113.42');
    expect(detailText).not.toContain('DO_NOT_LEAK_WORKFLOW_BODY');
    expect(detailText).not.toContain('PRIVATE_OUTPUT_TEXT');
    expect(detailText).not.toContain('ghp_...leak');
    expect(detailText).not.toContain('passwordHash');

    const detail = JSON.parse(detailText) as {
      user: {
        signupSource: string;
        latestDevice: { browser: string; os: string; ipPrefix: string; city: string; country: string };
        workflows: Array<{ name: string; nodeCount: number; triggerType: string }>;
        executions: Array<{ workflowName: string; status: string }>;
        connectedIntegrations: Array<{ provider: string; status: string }>;
        aiUsage: {
          totalTokens: number;
          keySourceLabel: string;
          modelBreakdown: Array<{ model: string; totalTokens: number }>;
          quota: { generationLimit: number };
        };
        plan: string;
      };
    };

    expect(detail.user.signupSource).toBe('github');
    expect(detail.user.latestDevice.browser).toBe('Chrome');
    expect(detail.user.latestDevice.os).toBe('macOS');
    expect(detail.user.latestDevice.ipPrefix).toBe('203.0.113.0/24');
    expect(detail.user.latestDevice.city).toBe('Bengaluru');
    expect(detail.user.latestDevice.country).toBe('IN');
    expect(detail.user.workflows.some((w) => w.name === `Detail Flow ${testRunId}` && w.triggerType === 'schedule_trigger')).toBe(true);
    expect(detail.user.executions.length).toBeGreaterThanOrEqual(1);
    expect(detail.user.connectedIntegrations).toEqual(
      expect.arrayContaining([expect.objectContaining({ provider: 'github', status: 'Healthy' })]),
    );
    expect(detail.user.aiUsage.totalTokens).toBe(4500);
    expect(detail.user.aiUsage.modelBreakdown[0]?.model).toBe('gemini-3.5-flash-lite');
    expect(detail.user.aiUsage.keySourceLabel).toBe('Server Default Key');
    expect(detail.user.aiUsage.quota.generationLimit).toBe(20);
    expect(detail.user.plan).toBe('free');

    // 2. Filter hide_test excludes testUserEmail
    const hideTestRes = await fetch(
      `${baseUrl}/api/v1/admin/users?search=${encodeURIComponent(testRunId)}&testFilter=hide_test`,
      { headers: { 'x-admin-secret': adminSecret } },
    );
    const hideTestJson = (await hideTestRes.json()) as { users: Array<{ id: string }> };
    expect(hideTestJson.users.some((u) => u.id === testUserId)).toBe(false);
    expect(hideTestJson.users.some((u) => u.id === aliceId)).toBe(true);

    // 3. Cannot delete real user (Bob) -> 400 CANNOT_DELETE_REAL_USER
    const deleteRealRes = await fetch(`${baseUrl}/api/v1/admin/users/${bobId}`, {
      method: 'DELETE',
      headers: { 'x-admin-secret': adminSecret, 'x-admin-actor': 'rohit@example.com' },
    });
    expect(deleteRealRes.status).toBe(400);

    // 4. Can delete flagged test user (testUserId) + audit logged
    const deleteTestRes = await fetch(`${baseUrl}/api/v1/admin/users/${testUserId}`, {
      method: 'DELETE',
      headers: { 'x-admin-secret': adminSecret, 'x-admin-actor': 'rohit@example.com' },
    });
    expect(deleteTestRes.status).toBe(200);
    expect(await prisma.user.findUnique({ where: { id: testUserId } })).toBeNull();

    const delAudit = await prisma.auditLog.findFirst({
      where: { action: 'admin.user.delete_test', resourceId: testUserId },
    });
    expect(delAudit).not.toBeNull();
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { encryptSecret, prisma, WorkflowStatus } from '@flowforge/database';
import { createApp } from './app.js';

dotenv.config({ path: '../../.env' });

describe('FlowForge Admin API & Login Tracking', () => {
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

  const aliceEmail = `admin-alice-${testRunId}@test.local`;
  const bobEmail = `admin-bob-${testRunId}@test.local`;
  const csvFormulaEmail = `=cmd-${testRunId}@test.local`;
  let aliceId = '';
  let bobId = '';
  let aliceWorkspaceId = '';

  beforeAll(async () => {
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
    const emails = [aliceEmail, bobEmail, csvFormulaEmail];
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

  it('tracks lastLoginAt, loginCount, and lastLoginProvider on email login', async () => {
    const password = 'StrongPassword123!';
    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Alice AdminTest',
        email: aliceEmail,
        password,
        timezone: 'Asia/Kolkata',
      }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as {
      user: { id: string };
      workspace: { id: string };
    };
    aliceId = regBody.user.id;
    aliceWorkspaceId = regBody.workspace.id;

    // First login
    const login1 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: aliceEmail, password }),
    });
    expect(login1.status).toBe(200);
    const login1Body = (await login1.json()) as {
      user: { loginCount: number; lastLoginProvider: string; lastLoginAt: string };
    };
    expect(login1Body.user.loginCount).toBe(1);
    expect(login1Body.user.lastLoginProvider).toBe('email');
    expect(login1Body.user.lastLoginAt).toBeTruthy();

    // Second login increments loginCount
    const login2 = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: aliceEmail, password }),
    });
    expect(login2.status).toBe(200);
    const login2Body = (await login2.json()) as {
      user: { loginCount: number };
    };
    expect(login2Body.user.loginCount).toBe(2);
  });

  it('returns stats, user list, user detail, and CSV export without leaking secrets or workflow contents', async () => {
    // Seed a workflow (with secret-like node config), credential, execution, and AI token logs for Alice
    const secretWorkflowName = `Secret Flow ${testRunId}`;
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: aliceWorkspaceId,
        createdById: aliceId,
        name: secretWorkflowName,
        status: WorkflowStatus.ACTIVE,
        draftGraphJson: {
          name: secretWorkflowName,
          nodes: [{ id: 'n1', type: 'manual_trigger', config: { confidentialNote: 'DO_NOT_LEAK_WORKFLOW_BODY' } }],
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
          name: secretWorkflowName,
          nodes: [{ id: 'n1', type: 'manual_trigger', config: { confidentialNote: 'DO_NOT_LEAK_WORKFLOW_BODY' } }],
          edges: [],
        },
      },
    });
    const enc = encryptSecret('sk-secret-api-key-do-not-leak', encryptionKey);
    await prisma.credential.create({
      data: {
        workspaceId: aliceWorkspaceId,
        createdById: aliceId,
        name: 'My Gemini Key',
        provider: 'gemini',
        encryptedData: enc.encryptedData,
        iv: enc.iv,
        authTag: enc.authTag,
        maskedPreview: 'sk-s...leak',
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
      },
    });
    await prisma.nodeExecution.create({
      data: {
        executionId: exec.id,
        nodeKey: 'n1',
        nodeType: 'ai_text_processor',
        status: 'SUCCESS',
        outputJson: {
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
          usage: {
            promptTokenCount: 2000,
            candidatesTokenCount: 1000,
            totalTokenCount: 3000,
          },
        },
      },
    });

    // Create Bob (Google user) and a formula-injection email user
    const bob = await prisma.user.create({
      data: {
        email: bobEmail,
        name: 'Bob GoogleUser',
        lastLoginProvider: 'google',
        lastLoginAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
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

    await prisma.user.create({
      data: {
        email: csvFormulaEmail,
        name: '+SUM(1,1)',
        lastLoginProvider: 'github',
      },
    });

    // 1. Stats
    const statsRes = await fetch(`${baseUrl}/api/v1/admin/stats`, {
      headers: {
        'x-admin-secret': adminSecret,
        'x-admin-actor': 'rohit@example.com',
      },
    });
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      totalUsers: number;
      signupsToday: number;
      activeUsers7d: number;
      totalWorkspaces: number;
      totalWorkflows: number;
      totalExecutions: number;
      aiUsage: { totalTokens: number; estimatedCostUsd: number };
      recentSignups: unknown[];
    };
    expect(stats.totalUsers).toBeGreaterThanOrEqual(3);
    expect(stats.signupsToday).toBeGreaterThanOrEqual(3);
    expect(stats.activeUsers7d).toBeGreaterThanOrEqual(2);
    expect(stats.totalWorkspaces).toBeGreaterThanOrEqual(1);
    expect(stats.totalWorkflows).toBeGreaterThanOrEqual(1);
    expect(stats.totalExecutions).toBeGreaterThanOrEqual(1);
    expect(stats.aiUsage.totalTokens).toBeGreaterThanOrEqual(4500);
    expect(stats.aiUsage.estimatedCostUsd).toBeGreaterThan(0);

    // 2. Users search & sort
    const searchRes = await fetch(
      `${baseUrl}/api/v1/admin/users?search=${encodeURIComponent(`admin-alice-${testRunId}`)}&sort=lastLogin&order=desc&page=1&limit=10`,
      { headers: { Authorization: `Bearer ${adminSecret}` } },
    );
    expect(searchRes.status).toBe(200);
    const searchBodyText = await searchRes.text();
    expect(searchBodyText).not.toContain('passwordHash');
    expect(searchBodyText).not.toContain('DO_NOT_LEAK_WORKFLOW_BODY');
    expect(searchBodyText).not.toContain('OAUTH_ACCESS_TOKEN_MUST_NOT_LEAK');
    expect(searchBodyText).not.toContain('sk-secret-api-key-do-not-leak');

    const searchJson = JSON.parse(searchBodyText) as {
      users: Array<{
        id: string;
        email: string;
        provider: string;
        loginCount: number;
        workspaceCount: number;
        workflowCount: number;
        executionCount: number;
        aiTokensUsed: number;
        estimatedAiCostUsd: number;
      }>;
      pagination: { total: number };
    };
    expect(searchJson.pagination.total).toBe(1);
    const aliceRow = searchJson.users[0]!;
    expect(aliceRow.id).toBe(aliceId);
    expect(aliceRow.provider).toBe('email');
    expect(aliceRow.loginCount).toBe(2);
    expect(aliceRow.workspaceCount).toBe(1);
    expect(aliceRow.workflowCount).toBe(1);
    expect(aliceRow.executionCount).toBe(1);
    expect(aliceRow.aiTokensUsed).toBe(4500);
    // 3000 prompt * 0.1 / 1M + 1500 candidates * 0.4 / 1M = 0.0003 + 0.0006 = 0.0009
    expect(aliceRow.estimatedAiCostUsd).toBe(0.0009);

    // 3. User detail (check Alice and Bob, verify zero secret leaks)
    const detailRes = await fetch(`${baseUrl}/api/v1/admin/users/${bobId}`, {
      headers: { 'x-admin-secret': adminSecret },
    });
    expect(detailRes.status).toBe(200);
    const detailText = await detailRes.text();
    expect(detailText).not.toContain('OAUTH_ACCESS_TOKEN_MUST_NOT_LEAK');
    expect(detailText).not.toContain('OAUTH_REFRESH_TOKEN_MUST_NOT_LEAK');
    const detailJson = JSON.parse(detailText) as { user: { provider: string; loginCount: number } };
    expect(detailJson.user.provider).toBe('google');
    expect(detailJson.user.loginCount).toBe(5);

    const aliceDetailRes = await fetch(`${baseUrl}/api/v1/admin/users/${aliceId}`, {
      headers: { 'x-admin-secret': adminSecret },
    });
    const aliceDetailText = await aliceDetailRes.text();
    expect(aliceDetailText).not.toContain('DO_NOT_LEAK_WORKFLOW_BODY');
    expect(aliceDetailText).not.toContain('PRIVATE_OUTPUT_TEXT');
    expect(aliceDetailText).not.toContain('sk-s...leak');
    expect(aliceDetailText).not.toContain('passwordHash');

    // 4. CSV export + formula neutralization
    const csvRes = await fetch(
      `${baseUrl}/api/v1/admin/users/export.csv?search=${encodeURIComponent(testRunId)}`,
      { headers: { 'x-admin-secret': adminSecret } },
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).toContain('id,name,email,provider,signupDate,lastLoginAt,loginCount');
    expect(csvText).toContain(aliceEmail);
    expect(csvText).toContain(`"'+SUM(1,1)"`);
    expect(csvText).toContain(`'${csvFormulaEmail}`);

    // 5. Audit logs recorded for admin access
    const adminAudits = await prisma.auditLog.findMany({
      where: { resourceType: 'admin_api' },
      orderBy: { createdAt: 'desc' },
    });
    const actions = adminAudits.map((a) => a.action);
    expect(actions).toContain('admin.stats.read');
    expect(actions).toContain('admin.users.list');
    expect(actions).toContain('admin.user.detail');
    expect(actions).toContain('admin.users.export_csv');
    const statsAudit = adminAudits.find((a) => a.action === 'admin.stats.read');
    expect((statsAudit?.details as { actor?: string } | null)?.actor).toBe('rohit@example.com');
  });
});

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { decryptSecret, prisma, WorkspaceRole } from '@flowforge/database';
import { createApp } from './app.js';

dotenv.config({ path: '../../.env' });

describe('FlowForge API Integration Suite', () => {
  let server: Server;
  let baseUrl: string;
  const testRunId = Date.now().toString(36);
  const encryptionKey =
    process.env.ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const authSecret =
    process.env.AUTH_SECRET ?? 'test_auth_secret_at_least_32_characters_long';

  let userAToken = '';
  let userAWorkspaceId = '';
  let userBToken = '';
  let userBEmail = '';
  let createdWorkflowId = '';

  beforeAll(async () => {
    const app = createApp({
      NODE_ENV: 'test',
      API_PORT: 0,
      CORS_ORIGIN: 'http://localhost:3000',
      LOG_LEVEL: 'error',
      AUTH_SECRET: authSecret,
      ENCRYPTION_KEY: encryptionKey,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    const emails = [`alice-${testRunId}@test.local`, `bob-${testRunId}@test.local`];
    await prisma.workspace.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({
      where: { email: { in: emails } },
    });
    await prisma.$disconnect();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('rejects unauthenticated requests to protected routes', async () => {
    const res = await fetch(`${baseUrl}/api/v1/workspaces`);
    expect(res.status).toBe(401);
  });

  it('registers User A with automatic personal workspace and logs in', async () => {
    const email = `alice-${testRunId}@test.local`;
    const password = 'StrongPassword123!';

    const regRes = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice Engineer', email, password }),
    });
    expect(regRes.status).toBe(201);
    const regBody = (await regRes.json()) as {
      user: { id: string; email: string };
      workspace: { id: string; isPersonal: boolean };
      token: string;
    };
    expect(regBody.user.email).toBe(email);
    expect(regBody.workspace.isPersonal).toBe(true);
    userAToken = regBody.token;
    userAWorkspaceId = regBody.workspace.id;

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as { token: string };
    expect(loginBody.token).toBeTruthy();
  });

  it('rejects invalid login credentials', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `alice-${testRunId}@test.local`,
        password: 'WrongPassword123!',
      }),
    });
    expect(res.status).toBe(401);
  });

  it('rejects invalid registration payload with 400 validation error', async () => {
    const res = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'A', email: 'not-an-email', password: 'weak' }),
    });
    expect(res.status).toBe(400);
  });

  it('supports workflow CRUD and dashboard stats', async () => {
    const createRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({
        name: 'API Test Workflow',
        description: 'Created during integration test',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { workflow: { id: string; name: string } };
    createdWorkflowId = created.workflow.id;

    const patchRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows/${createdWorkflowId}`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${userAToken}`,
        },
        body: JSON.stringify({ name: 'Renamed Test Workflow' }),
      },
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { workflow: { name: string } };
    expect(patched.workflow.name).toBe('Renamed Test Workflow');

    const dupRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows/${createdWorkflowId}/duplicate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userAToken}` },
      },
    );
    expect(dupRes.status).toBe(201);

    const dashRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/dashboard`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    expect(dashRes.status).toBe(200);
    const dash = (await dashRes.json()) as {
      stats: { totalWorkflows: number; totalExecutions: number; successRate: number | null };
    };
    expect(dash.stats.totalWorkflows).toBe(2);
    expect(dash.stats.totalExecutions).toBe(0);
    expect(dash.stats.successRate).toBeNull();
  });

  it('creates draft workflow from official template', async () => {
    const tplRes = await fetch(`${baseUrl}/api/v1/templates`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    expect(tplRes.status).toBe(200);
    const tplBody = (await tplRes.json()) as { templates: Array<{ id: string; title: string }> };
    expect(tplBody.templates.length).toBeGreaterThanOrEqual(6);

    const useRes = await fetch(
      `${baseUrl}/api/v1/templates/workspaces/${userAWorkspaceId}/use/${tplBody.templates[0]!.id}`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userAToken}` },
      },
    );
    expect(useRes.status).toBe(201);
  });

  it('encrypts credentials and never exposes plaintext or ciphertext in API responses', async () => {
    const secretValue = 'ghp_super_secret_token_987654321';
    const createRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/credentials`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({
        name: 'GitHub PAT',
        provider: 'github',
        secret: secretValue,
      }),
    });
    expect(createRes.status).toBe(201);
    const body = (await createRes.json()) as {
      credential: Record<string, unknown>;
    };
    expect(body.credential.maskedPreview).toContain('4321');
    expect(body.credential.encryptedData).toBeUndefined();
    expect(body.credential.iv).toBeUndefined();
    expect(body.credential.authTag).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(secretValue);

    const dbCred = await prisma.credential.findUnique({
      where: { id: String(body.credential.id) },
    });
    expect(dbCred).not.toBeNull();
    expect(
      decryptSecret(
        {
          encryptedData: dbCred!.encryptedData,
          iv: dbCred!.iv,
          authTag: dbCred!.authTag,
        },
        encryptionKey,
      ),
    ).toBe(secretValue);
  });

  it('enforces cross-workspace isolation and role-based permissions', async () => {
    userBEmail = `bob-${testRunId}@test.local`;
    const regB = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Bob Builder', email: userBEmail, password: 'StrongPassword123!' }),
    });
    const bodyB = (await regB.json()) as { token: string };
    userBToken = bodyB.token;

    // User B cannot access User A's workspace workflows
    const crossRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    expect(crossRes.status).toBe(403);

    // Add User B as VIEWER to User A's workspace
    const addMemberRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/members`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userAToken}`,
      },
      body: JSON.stringify({ email: userBEmail, role: WorkspaceRole.VIEWER }),
    });
    expect(addMemberRes.status).toBe(201);

    // User B as VIEWER can read workflows, but cannot create or delete them
    const readRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    expect(readRes.status).toBe(200);

    const writeRes = await fetch(`${baseUrl}/api/v1/workspaces/${userAWorkspaceId}/workflows`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userBToken}`,
      },
      body: JSON.stringify({ name: 'Unauthorized Workflow' }),
    });
    expect(writeRes.status).toBe(403);
  });
});

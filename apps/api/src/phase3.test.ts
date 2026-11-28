import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { prisma, WorkspaceRole } from '@flowforge/database';
import { createApp } from './app.js';

dotenv.config({ path: '../../.env' });

describe('Phase 3 Editor Draft & Versioning API', () => {
  let server: Server;
  let baseUrl: string;
  const runId = `p3-${Date.now().toString(36)}`;
  const encryptionKey =
    process.env.ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const authSecret =
    process.env.AUTH_SECRET ?? 'test_auth_secret_at_least_32_characters_long';

  let ownerToken = '';
  let ownerWsId = '';
  let viewerToken = '';
  let otherToken = '';
  let otherWsId = '';
  let workflowId = '';
  let v1Id = '';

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
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const regOwner = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Owner User',
        email: `owner-${runId}@test.local`,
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
        name: 'Viewer User',
        email: `viewer-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    const viewerBody = (await regViewer.json()) as { token: string };
    viewerToken = viewerBody.token;

    await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ email: `viewer-${runId}@test.local`, role: WorkspaceRole.VIEWER }),
    });

    const regOther = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Other User',
        email: `other-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    const otherBody = (await regOther.json()) as { token: string; workspace: { id: string } };
    otherToken = otherBody.token;
    otherWsId = otherBody.workspace.id;

    const createWf = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ name: 'Editor Test Flow' }),
    });
    const wfBody = (await createWf.json()) as {
      workflow: { id: string; versions: Array<{ id: string }> };
    };
    workflowId = wfBody.workflow.id;
    v1Id = wfBody.workflow.versions[0]!.id;
  });

  afterAll(async () => {
    const emails = [
      `owner-${runId}@test.local`,
      `viewer-${runId}@test.local`,
      `other-${runId}@test.local`,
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

  it('saves mutable draft and enforces optimistic concurrency revision check', async () => {
    const draftPayload = {
      revision: 1,
      name: 'Updated Flow',
      draftGraphJson: {
        name: 'Updated Flow',
        nodes: [
          {
            id: 'n1',
            type: 'manual_trigger',
            category: 'trigger',
            label: 'Manual Start',
            position: { x: 100, y: 100 },
            config: { sampleInputJson: '{}' },
          },
        ],
        edges: [],
      },
      viewportJson: { x: 10, y: 20, zoom: 1.1 },
    };

    const okRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify(draftPayload),
      },
    );
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { workflow: { revision: number } };
    expect(okBody.workflow.revision).toBe(2);

    // Stale revision 1 must be rejected with 409 REVISION_CONFLICT
    const conflictRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify(draftPayload),
      },
    );
    expect(conflictRes.status).toBe(409);
  });

  it('rejects structural graph cycles on the backend', async () => {
    const res = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({
          revision: 2,
          draftGraphJson: {
            name: 'Cyclic Flow',
            nodes: [
              {
                id: 'n1',
                type: 'http_request',
                category: 'action',
                label: 'A',
                position: { x: 0, y: 0 },
                config: { url: 'https://example.com' },
              },
              {
                id: 'n2',
                type: 'http_request',
                category: 'action',
                label: 'B',
                position: { x: 200, y: 0 },
                config: { url: 'https://example.com' },
              },
            ],
            edges: [
              { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'out', targetHandle: 'in' },
              { id: 'e2', source: 'n2', target: 'n1', sourceHandle: 'out', targetHandle: 'in' },
            ],
          },
        }),
      },
    );
    expect(res.status).toBe(400);
  });

  it('rejects cross-workspace credential references', async () => {
    const credRes = await fetch(`${baseUrl}/api/v1/workspaces/${otherWsId}/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherToken}` },
      body: JSON.stringify({ name: 'Other Key', provider: 'gemini', secret: 'secret-123456' }),
    });
    const credBody = (await credRes.json()) as { credential: { id: string } };

    const res = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({
          revision: 2,
          draftGraphJson: {
            name: 'Cross Cred Flow',
            nodes: [
              {
                id: 'n1',
                type: 'ai_text_processor',
                category: 'action',
                label: 'AI',
                position: { x: 0, y: 0 },
                config: { provider: 'gemini', model: 'gemini-2.5-flash', prompt: 'Hi' },
                credentialId: credBody.credential.id,
              },
            ],
            edges: [],
          },
        }),
      },
    );
    expect(res.status).toBe(403);
  });

  it('creates immutable version snapshots and restores v1 without mutating it', async () => {
    const v2Res = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/versions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
        body: JSON.stringify({ changelog: 'Added manual trigger' }),
      },
    );
    expect(v2Res.status).toBe(201);
    const v2Body = (await v2Res.json()) as { version: { version: number } };
    expect(v2Body.version.version).toBe(2);

    const restoreRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/versions/${v1Id}/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ownerToken}` },
      },
    );
    expect(restoreRes.status).toBe(200);
  });

  it('enforces read-only VIEWER permissions and workspace isolation on editor endpoints', async () => {
    const viewerDraft = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/draft`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
        body: JSON.stringify({
          revision: 4,
          draftGraphJson: { name: 'Blocked', nodes: [], edges: [] },
        }),
      },
    );
    expect(viewerDraft.status).toBe(403);

    const otherGet = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}`,
      {
        headers: { Authorization: `Bearer ${otherToken}` },
      },
    );
    expect(otherGet.status).toBe(403);
  });
});

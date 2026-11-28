import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import bcrypt from 'bcryptjs';
import { encryptSecret, prisma, WorkflowStatus, WorkspaceRole } from '@flowforge/database';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';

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

describe('Account Email Change & Google Account Linking Security', () => {
  let server: Server;
  let baseUrl = '';
  let userId = '';
  let workspaceId = '';
  let credentialId = '';
  let workflowId = '';
  let otherUserId = '';
  const suffix = Date.now().toString(36);
  const initialEmail = `acct-orig-${suffix}@example.com`;
  const otherEmail = `acct-other-${suffix}@example.com`;
  const newEmail = `acct-new-${suffix}@example.com`;
  const password = 'StrongPassword123!';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const passwordHash = await bcrypt.hash(password, 10);
    const user = await prisma.user.create({
      data: { email: initialEmail, name: 'Original User', passwordHash },
    });
    const other = await prisma.user.create({
      data: { email: otherEmail, name: 'Other User', passwordHash },
    });
    const ws = await prisma.workspace.create({
      data: {
        name: 'Preserved Workspace',
        slug: `preserved-ws-${suffix}`,
        isPersonal: true,
        members: { create: { userId: user.id, role: WorkspaceRole.OWNER } },
      },
    });
    const enc = encryptSecret('secret-token-value', env.ENCRYPTION_KEY);
    const cred = await prisma.credential.create({
      data: {
        workspaceId: ws.id,
        createdById: user.id,
        name: 'Preserved Cred',
        provider: 'github',
        ...enc,
        maskedPreview: '****alue',
      },
    });
    const wf = await prisma.workflow.create({
      data: {
        workspaceId: ws.id,
        createdById: user.id,
        name: 'Preserved Workflow',
        status: WorkflowStatus.DRAFT,
      },
    });

    userId = user.id;
    otherUserId = other.id;
    workspaceId = ws.id;
    credentialId = cred.id;
    workflowId = wf.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects wrong password during reauthentication and prevents duplicate email takeover', async () => {
    const auth = await mintAuthHeader(userId, env.AUTH_SECRET);

    const badPass = await fetch(`${baseUrl}/api/v1/auth/email-change/initiate`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newEmail, currentPassword: 'WrongPassword!' }),
    });
    expect(badPass.status).toBe(401);

    const dupEmail = await fetch(`${baseUrl}/api/v1/auth/email-change/initiate`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newEmail: otherEmail, currentPassword: password }),
    });
    expect(dupEmail.status).toBe(409);
  });

  it('requires verification and explicit confirmation, preserves User ID/data, and prevents replay', async () => {
    const auth = await mintAuthHeader(userId, env.AUTH_SECRET);

    const initRes = await fetch(`${baseUrl}/api/v1/auth/email-change/initiate`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ newEmail, currentPassword: password, linkGoogle: false }),
    });
    expect(initRes.status).toBe(201);
    const initBody = (await initRes.json()) as {
      request: { id: string };
      devVerificationCode: string;
    };
    const requestId = initBody.request.id;

    // Cannot confirm before email verification
    const prematureConfirm = await fetch(`${baseUrl}/api/v1/auth/email-change/confirm`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, explicitConfirm: true }),
    });
    expect(prematureConfirm.status).toBe(400);

    // Wrong code fails
    const badCode = await fetch(`${baseUrl}/api/v1/auth/email-change/verify-code`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, code: '000000' }),
    });
    expect(badCode.status).toBe(400);

    // Correct code verifies
    const verifyRes = await fetch(`${baseUrl}/api/v1/auth/email-change/verify-code`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, code: initBody.devVerificationCode }),
    });
    expect(verifyRes.status).toBe(200);

    // Explicit confirm updates the SAME User record
    const confirmRes = await fetch(`${baseUrl}/api/v1/auth/email-change/confirm`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, explicitConfirm: true }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmBody = (await confirmRes.json()) as { user: { id: string; email: string } };
    expect(confirmBody.user.id).toBe(userId);
    expect(confirmBody.user.email).toBe(newEmail);

    // Replay fails
    const replayRes = await fetch(`${baseUrl}/api/v1/auth/email-change/confirm`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId, explicitConfirm: true }),
    });
    expect(replayRes.status).toBe(400);

    // Preserved workspace, credential, and workflow
    const preservedWs = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    expect(preservedWs?.role).toBe(WorkspaceRole.OWNER);
    expect(await prisma.credential.findUnique({ where: { id: credentialId } })).not.toBeNull();
    expect(await prisma.workflow.findUnique({ where: { id: workflowId } })).not.toBeNull();

    // Login works with new email and fails with old email
    const loginNew = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: newEmail, password }),
    });
    expect(loginNew.status).toBe(200);

    const loginOld = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: initialEmail, password }),
    });
    expect(loginOld.status).toBe(401);
  });

  it('prevents linking a Google account already linked to another user', async () => {
    const googleSub = `google-sub-${suffix}`;
    await prisma.account.create({
      data: {
        userId: otherUserId,
        type: 'oauth',
        provider: 'google',
        providerAccountId: googleSub,
      },
    });

    const auth = await mintAuthHeader(userId, env.AUTH_SECRET);
    const initRes = await fetch(`${baseUrl}/api/v1/auth/email-change/initiate`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newEmail: `hijack-${suffix}@example.com`,
        currentPassword: password,
        linkGoogle: true,
      }),
    });
    const initBody = (await initRes.json()) as { request: { id: string } };

    // Simulate a Google callback having attached that conflicting sub
    await prisma.emailChangeRequest.update({
      where: { id: initBody.request.id },
      data: { emailVerifiedAt: new Date(), googleAccountId: googleSub, googleEmail: `hijack-${suffix}@example.com` },
    });

    const confirmRes = await fetch(`${baseUrl}/api/v1/auth/email-change/confirm`, {
      method: 'POST',
      headers: { Authorization: auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requestId: initBody.request.id, explicitConfirm: true }),
    });
    expect(confirmRes.status).toBe(409);
  });
});

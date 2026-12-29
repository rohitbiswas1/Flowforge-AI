import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { SignJWT } from 'jose';
import { encryptSecret, prisma } from '@flowforge/database';
import { createApp } from './app.js';
import { loadEnv, validateEnv } from './config/env.js';
import {
  consumeDefaultAiQuota,
  DAILY_DEFAULT_GENERATION_LIMIT,
  DAILY_DEFAULT_NODE_RUN_LIMIT,
  DAILY_LIMIT_MESSAGE,
  GEMINI_KEY_HELP_URL,
  getDailyAiUsage,
  resetDefaultAiRateLimitForUser,
  resolveGeminiCredentialForUser,
} from './services/default-ai-quota.js';
import { getNodeExecutor } from './engine/executors.js';
import type { NodeExecutionContext } from './engine/types.js';
import * as geminiClient from './ai/gemini-client.js';

const SECRET_DEFAULT_KEY = 'AIzaSyTestDefaultServerSecretKeyNeverLeak123';
const baseEnv = loadEnv();
const env = validateEnv({
  ...process.env,
  NODE_ENV: 'test',
  API_PORT: '4000',
  CORS_ORIGIN: 'http://localhost:3002',
  AUTH_SECRET: baseEnv.AUTH_SECRET,
  ENCRYPTION_KEY: baseEnv.ENCRYPTION_KEY,
  GEMINI_DEFAULT_API_KEY: SECRET_DEFAULT_KEY,
  GEMINI_DEFAULT_MODEL: 'gemini-3.5-flash-lite',
});

describe('Default Server Gemini Key & Per-User Daily Quota', () => {
  let server: Server;
  let baseUrl = '';
  let userNoKeyId = '';
  let userNoKeyWsId = '';
  let userNoKeyToken = '';
  let userWithKeyId = '';
  let userWithKeyWsId = '';

  beforeAll(async () => {
    const app = createApp(env);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const u1 = await prisma.user.create({
      data: {
        email: `default-ai-u1-${Date.now()}@flowforge.local`,
        name: 'Free Tier User',
        passwordHash: 'hashed',
      },
    });
    userNoKeyId = u1.id;
    const ws1 = await prisma.workspace.create({
      data: {
        name: 'Free Tier Workspace',
        slug: `free-ws-${Date.now()}`,
        members: { create: { userId: userNoKeyId, role: 'OWNER' } },
      },
    });
    userNoKeyWsId = ws1.id;
    userNoKeyToken = await new SignJWT({ sub: userNoKeyId, email: u1.email, name: u1.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(env.AUTH_SECRET));

    const u2 = await prisma.user.create({
      data: {
        email: `own-ai-u2-${Date.now()}@flowforge.local`,
        name: 'Own Key User',
        passwordHash: 'hashed',
      },
    });
    userWithKeyId = u2.id;
    const ws2 = await prisma.workspace.create({
      data: {
        name: 'Own Key Workspace',
        slug: `own-ws-${Date.now()}`,
        members: { create: { userId: userWithKeyId, role: 'OWNER' } },
      },
    });
    userWithKeyWsId = ws2.id;

    const enc = encryptSecret('AIzaSyUserPersonalKey999', env.ENCRYPTION_KEY);
    await prisma.credential.create({
      data: {
        workspaceId: userWithKeyWsId,
        createdById: userWithKeyId,
        name: 'Personal Gemini Key',
        provider: 'gemini',
        authType: 'api_key',
        encryptedData: enc.encryptedData,
        iv: enc.iv,
        authTag: enc.authTag,
        maskedPreview: 'AIza...y999',
        healthStatus: 'HEALTHY',
        scopes: [],
      },
    });
  });

  afterAll(async () => {
    for (const wsId of [userNoKeyWsId, userWithKeyWsId]) {
      if (wsId) await prisma.workspace.delete({ where: { id: wsId } }).catch(() => {});
    }
    for (const uid of [userNoKeyId, userWithKeyId]) {
      if (uid) await prisma.user.delete({ where: { id: uid } }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('exposes serverKeyConfigured and gemini-3.5-flash-lite without leaking the key, and allows user without key to generate', async () => {
    const statusRes = await fetch(`${baseUrl}/api/v1/workspaces/${userNoKeyWsId}/ai/status`, {
      headers: { Authorization: `Bearer ${userNoKeyToken}` },
    });
    expect(statusRes.status).toBe(200);
    const statusText = await statusRes.text();
    expect(statusText).not.toContain(SECRET_DEFAULT_KEY);
    expect(statusText).not.toContain(SECRET_DEFAULT_KEY.slice(0, 10));
    const statusJson = JSON.parse(statusText) as {
      configured: boolean;
      serverKeyConfigured: boolean;
      defaultModel: string;
      workspaceGeminiCredentials: unknown[];
    };
    expect(statusJson.configured).toBe(true);
    expect(statusJson.serverKeyConfigured).toBe(true);
    expect(statusJson.defaultModel).toBe('gemini-3.5-flash-lite');
    expect(statusJson.workspaceGeminiCredentials).toHaveLength(0);

    let capturedApiKey = '';
    const genSpy = vi.spyOn(geminiClient, 'generateJsonWithGemini').mockImplementation(async (_sys, _usr, opts) => {
      capturedApiKey = opts.apiKey;
      return {
        text: JSON.stringify({
          name: 'Default Key Flow',
          description: 'Generated using server default key',
          detectedLanguage: 'en',
          explanation: 'Simple manual flow',
          nodes: [
            {
              id: 'n1',
              type: 'manual_trigger',
              label: 'Start',
              position: { x: 0, y: 0 },
              config: { sampleInputJson: '{}' },
              explanation: 'Trigger',
            },
          ],
          edges: [],
          requiredCredentials: [],
          missingParameters: [],
          clarificationQuestions: [],
          warnings: [],
          assumptions: [],
          unsupportedRequests: [],
        }),
        model: opts.model,
        latencyMs: 12,
        usage: null,
      };
    });

    try {
      const genRes = await fetch(`${baseUrl}/api/v1/workspaces/${userNoKeyWsId}/ai/generate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${userNoKeyToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt: 'Create a simple manual workflow' }),
      });
      const genText = await genRes.text();
      expect(genRes.status).toBe(200);
      expect(capturedApiKey).toBe(SECRET_DEFAULT_KEY);
      expect(genText).not.toContain(SECRET_DEFAULT_KEY);

      const usage = await getDailyAiUsage(userNoKeyId);
      expect(usage.generationUsed).toBe(1);
    } finally {
      genSpy.mockRestore();
    }
  });

  it('prefers the user own Gemini credential over the default server key and never leaks key on AI errors', async () => {
    const resolvedOwn = await resolveGeminiCredentialForUser({
      workspaceId: userWithKeyWsId,
      env,
    });
    expect(resolvedOwn.source).toBe('user');
    expect(resolvedOwn.apiKey).toBe('AIzaSyUserPersonalKey999');

    const resolvedFree = await resolveGeminiCredentialForUser({
      workspaceId: userNoKeyWsId,
      env,
    });
    expect(resolvedFree.source).toBe('default_server');
    expect(resolvedFree.apiKey).toBe(SECRET_DEFAULT_KEY);

    // Simulate runtime ai_text_processor error containing the raw API key -> must be redacted
    const errSpy = vi
      .spyOn(geminiClient, 'callGeminiWithRetryAndFallback')
      .mockRejectedValue(new Error(`Upstream failed for key ${SECRET_DEFAULT_KEY}`));
    try {
      const aiExec = getNodeExecutor('ai_text_processor')!;
      const ctx: NodeExecutionContext = {
        executionId: 'exec-redact',
        workflowId: 'wf-redact',
        workspaceId: userNoKeyWsId,
        workflowStartedAt: new Date().toISOString(),
        triggerType: 'manual',
        signal: new AbortController().signal,
        limits: {
          maxWorkflowDurationMs: 10000,
          maxNodeDurationMs: 10000,
          maxNodeConcurrency: 1,
          maxPayloadBytes: 100000,
          maxHttpResponseBytes: 100000,
          maxLogBytes: 10000,
          maxRetryAttempts: 1,
          maxDelaySeconds: 10,
        },
        nodeOutputs: {},
        getCredential: async () => '',
        resolveGeminiKey: async () => ({ apiKey: SECRET_DEFAULT_KEY, source: 'default_server' }),
        log: () => {},
      };

      await expect(
        aiExec({
          node: {
            id: 'ai1',
            type: 'ai_text_processor',
            category: 'action',
            label: 'AI',
            position: { x: 0, y: 0 },
            config: { prompt: 'Summarize', model: 'gemini-3.5-flash-lite' },
          },
          input: { text: 'hello' },
          context: ctx,
        }),
      ).rejects.toSatisfy((err: Error) => !err.message.includes(SECRET_DEFAULT_KEY));
    } finally {
      errSpy.mockRestore();
    }
  });

  it('enforces 20 generations/day and 50 AI node runs/day on default key with upgrade link', async () => {
    resetDefaultAiRateLimitForUser(userNoKeyId);

    // Exhaust remaining generation quota up to 20
    const beforeUsage = await getDailyAiUsage(userNoKeyId);
    for (let i = beforeUsage.generationUsed; i < DAILY_DEFAULT_GENERATION_LIMIT; i++) {
      await consumeDefaultAiQuota({
        userId: userNoKeyId,
        kind: 'generation',
        enforceMinuteLimit: false,
      });
    }

    // 21st generation must fail with DAILY_FREE_AI_LIMIT_REACHED and helpUrl
    const blockedRes = await fetch(`${baseUrl}/api/v1/workspaces/${userNoKeyWsId}/ai/generate`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${userNoKeyToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt: 'Another workflow' }),
    });
    expect(blockedRes.status).toBe(429);
    const blockedBody = (await blockedRes.json()) as {
      error: { code: string; message: string; details?: { helpUrl?: string } };
    };
    expect(blockedBody.error.code).toBe('DAILY_FREE_AI_LIMIT_REACHED');
    expect(blockedBody.error.message).toBe(DAILY_LIMIT_MESSAGE);
    expect(blockedBody.error.details?.helpUrl).toBe(GEMINI_KEY_HELP_URL);

    // Exhaust 50 node runs/day
    for (let i = 0; i < DAILY_DEFAULT_NODE_RUN_LIMIT; i++) {
      await consumeDefaultAiQuota({
        userId: userNoKeyId,
        kind: 'node_run',
        enforceMinuteLimit: false,
      });
    }

    await expect(
      consumeDefaultAiQuota({
        userId: userNoKeyId,
        kind: 'node_run',
        enforceMinuteLimit: false,
      }),
    ).rejects.toMatchObject({
      statusCode: 429,
      code: 'DAILY_FREE_AI_LIMIT_REACHED',
      message: DAILY_LIMIT_MESSAGE,
    });
  });
});

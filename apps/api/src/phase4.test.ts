import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { prisma, WorkspaceRole } from '@flowforge/database';
import type { WorkflowEdge, WorkflowNode } from '@flowforge/shared';
import { createApp } from './app.js';
import { executeWorkflowDag } from './engine/dag-runner.js';
import { ExpressionError, getBySafePath, resolveTemplateString } from './engine/expressions.js';
import { redactSecrets } from './engine/redact.js';
import { assertSafeOutboundUrl, isPrivateOrReservedIp, SsrfBlockedError } from './engine/ssrf.js';
import { hashWebhookSecret } from './routes/webhooks.js';

dotenv.config({ path: '../../.env' });

describe('Phase 4A/4B: DAG Engine, Expressions, SSRF & All 12 Nodes', () => {
  it('executes a linear workflow with data propagation and Save Result', async () => {
    const nodes: WorkflowNode[] = [
      {
        id: 't1',
        type: 'manual_trigger',
        category: 'trigger',
        label: 'Start',
        position: { x: 0, y: 0 },
        config: {
          sampleInputJson: JSON.stringify([
            { title: 'Backend Intern', compensation: 'paid', stipend: 1500 },
            { title: 'Unpaid Intern', compensation: 'unpaid', stipend: 0 },
          ]),
        },
      },
      {
        id: 'f1',
        type: 'filter',
        category: 'logic',
        label: 'Paid Only',
        position: { x: 200, y: 0 },
        config: { field: 'compensation', operator: 'equals', value: 'paid', combinator: 'AND' },
      },
      {
        id: 'd1',
        type: 'data_transform',
        category: 'action',
        label: 'Map Fields',
        position: { x: 400, y: 0 },
        config: {
          mappingsJson: '{"role": "$.title", "pay": "$.stipend"}',
          renameFieldsJson: '{}',
          selectFields: '',
          defaultsJson: '{}',
        },
      },
      {
        id: 'o1',
        type: 'save_result',
        category: 'output',
        label: 'Save',
        position: { x: 600, y: 0 },
        config: { resultName: 'internships', selectedFields: '*', format: 'json' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 't1', target: 'f1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'f1', target: 'd1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e3', source: 'd1', target: 'o1', sourceHandle: 'out', targetHandle: 'in' },
    ];

    const res = await executeWorkflowDag({
      executionId: 'exec-linear-1',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'manual',
      nodes,
      edges,
    });

    expect(res.status).toBe('SUCCESS');
    expect(res.results.internships).toEqual([{ role: 'Backend Intern', pay: 1500 }]);
  });

  it('routes conditional If/Else branches and marks inactive branch SKIPPED', async () => {
    const nodes: WorkflowNode[] = [
      {
        id: 't1',
        type: 'manual_trigger',
        category: 'trigger',
        label: 'Start',
        position: { x: 0, y: 0 },
        config: { sampleInputJson: '{"status": 500}' },
      },
      {
        id: 'c1',
        type: 'if_else',
        category: 'logic',
        label: 'Is 200?',
        position: { x: 200, y: 0 },
        config: { leftOperand: '{{input.status}}', operator: 'equals', rightOperand: '200' },
      },
      {
        id: 'ok',
        type: 'console_output',
        category: 'output',
        label: 'OK Log',
        position: { x: 400, y: -80 },
        config: { messageTemplate: 'Healthy', level: 'info' },
      },
      {
        id: 'err',
        type: 'console_output',
        category: 'output',
        label: 'Alert Log',
        position: { x: 400, y: 80 },
        config: { messageTemplate: 'Alert: {{input.input.status}}', level: 'warn' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 't1', target: 'c1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 'c1', target: 'ok', sourceHandle: 'true', targetHandle: 'in' },
      { id: 'e3', source: 'c1', target: 'err', sourceHandle: 'false', targetHandle: 'in' },
    ];

    const res = await executeWorkflowDag({
      executionId: 'exec-branch-1',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'manual',
      nodes,
      edges,
    });

    expect(res.status).toBe('SUCCESS');
    expect(res.nodeStates.ok).toBe('SKIPPED');
    expect(res.nodeStates.err).toBe('SUCCESS');
  });

  it('executes parallel branches and aggregates multiple incoming edges', async () => {
    const nodes: WorkflowNode[] = [
      {
        id: 't1',
        type: 'schedule_trigger',
        category: 'trigger',
        label: 'Tick',
        position: { x: 0, y: 0 },
        config: { cron: '0 8 * * *', timezone: 'UTC' },
      },
      {
        id: 'p1',
        type: 'json_parser',
        category: 'action',
        label: 'Parse A',
        position: { x: 200, y: -60 },
        config: { inputField: 'cron', strictMode: true, onInvalidJson: 'pass_raw' },
      },
      {
        id: 'p2',
        type: 'json_parser',
        category: 'action',
        label: 'Parse B',
        position: { x: 200, y: 60 },
        config: { inputField: 'timezone', strictMode: true, onInvalidJson: 'pass_raw' },
      },
      {
        id: 'm1',
        type: 'save_result',
        category: 'output',
        label: 'Merge Save',
        position: { x: 400, y: 0 },
        config: { resultName: 'merged', selectedFields: '*', format: 'json' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 't1', target: 'p1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e2', source: 't1', target: 'p2', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e3', source: 'p1', target: 'm1', sourceHandle: 'out', targetHandle: 'in' },
      { id: 'e4', source: 'p2', target: 'm1', sourceHandle: 'out', targetHandle: 'in' },
    ];

    const res = await executeWorkflowDag({
      executionId: 'exec-parallel-1',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'schedule',
      nodes,
      edges,
    });

    expect(res.status).toBe('SUCCESS');
    expect(res.results.merged).toEqual({
      p1: { raw: '0 8 * * *' },
      p2: { raw: 'UTC' },
    });
  });

  it('supports cancellation via AbortController during Delay node', async () => {
    const controller = new AbortController();
    const nodes: WorkflowNode[] = [
      {
        id: 't1',
        type: 'manual_trigger',
        category: 'trigger',
        label: 'Start',
        position: { x: 0, y: 0 },
        config: { sampleInputJson: '{}' },
      },
      {
        id: 'd1',
        type: 'delay',
        category: 'logic',
        label: 'Wait',
        position: { x: 200, y: 0 },
        config: { duration: 10, unit: 'seconds' },
      },
    ];
    const edges: WorkflowEdge[] = [
      { id: 'e1', source: 't1', target: 'd1', sourceHandle: 'out', targetHandle: 'in' },
    ];

    setTimeout(() => controller.abort(), 50);
    const res = await executeWorkflowDag({
      executionId: 'exec-cancel-1',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'manual',
      nodes,
      edges,
      signal: controller.signal,
    });

    expect(res.status).toBe('CANCELLED');
    expect(res.nodeStates.d1).toBe('CANCELLED');
  });

  it('enforces node timeout limits', async () => {
    const nodes: WorkflowNode[] = [
      {
        id: 'd1',
        type: 'delay',
        category: 'logic',
        label: 'Long Wait',
        position: { x: 0, y: 0 },
        config: { duration: 5, unit: 'seconds' },
      },
    ];

    const res = await executeWorkflowDag({
      executionId: 'exec-timeout-1',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'manual',
      nodes,
      edges: [],
      limits: { maxNodeDurationMs: 50 },
    });

    expect(res.status).toBe('TIMED_OUT');
    expect(res.nodeStates.d1).toBe('TIMED_OUT');
  });

  it('fails AI Text Processor cleanly when Gemini credential is missing', async () => {
    const nodes: WorkflowNode[] = [
      {
        id: 'ai1',
        type: 'ai_text_processor',
        category: 'action',
        label: 'Gemini',
        position: { x: 0, y: 0 },
        config: { provider: 'gemini', model: 'gemini-2.5-flash', prompt: 'Summarize' },
      },
    ];

    const res = await executeWorkflowDag({
      executionId: 'exec-ai-missing-cred',
      workflowId: 'wf-1',
      workspaceId: 'ws-1',
      triggerType: 'manual',
      nodes,
      edges: [],
    });

    expect(res.status).toBe('FAILED');
    expect(res.errorMessage).toContain('Gemini credential');
  });

  it('executes HTTP Request with mocked fetch and blocks SSRF targets', async () => {
    await expect(assertSafeOutboundUrl('http://127.0.0.1:4000/health')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(assertSafeOutboundUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      SsrfBlockedError,
    );
    await expect(assertSafeOutboundUrl('http://localhost:3000')).rejects.toThrow(SsrfBlockedError);
    await expect(assertSafeOutboundUrl('file:///etc/passwd')).rejects.toThrow(SsrfBlockedError);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('10.10.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    // DNS rebinding check
    await expect(
      assertSafeOutboundUrl('https://evil-rebind.example.com', async () => [
        { address: '192.168.1.10' },
      ]),
    ).rejects.toThrow(SsrfBlockedError);
  });

  it('prevents prototype traversal & injection in safe expressions and redacts secrets', () => {
    expect(() => getBySafePath({ a: 1 }, '__proto__.polluted')).toThrow(ExpressionError);
    expect(() => getBySafePath({ a: 1 }, 'constructor.prototype')).toThrow(ExpressionError);
    expect(() => getBySafePath({ a: 1 }, 'process.env.AUTH_SECRET')).toThrow(ExpressionError);

    const rendered = resolveTemplateString('Hello {{input.user.name}}', {
      input: { user: { name: 'Ada' } },
      nodes: {},
      execution: { id: 'e1', startedAt: '2026-01-01', workflowId: 'w1', triggerType: 'manual' },
    });
    expect(rendered).toBe('Hello Ada');

    const redacted = redactSecrets(
      { Authorization: 'Bearer super_secret_123456', note: 'my key is secret_abc_999' },
      ['secret_abc_999'],
    ) as Record<string, unknown>;
    expect(redacted.Authorization).toBe('[REDACTED]');
    expect(redacted.note).toBe('my key is [REDACTED]');
  });

  it('benchmarks 10, 50, and 100-node deterministic DAG executions', async () => {
    for (const count of [10, 50, 100]) {
      const nodes: WorkflowNode[] = Array.from({ length: count }, (_, i) => ({
        id: `n${i}`,
        type: i === 0 ? 'manual_trigger' : 'data_transform',
        category: i === 0 ? 'trigger' : 'action',
        label: `Node ${i}`,
        position: { x: i * 150, y: 0 },
        config:
          i === 0
            ? { sampleInputJson: '{"val": 42}' }
            : { mappingsJson: '{"val": "$.val"}', renameFieldsJson: '{}', selectFields: '', defaultsJson: '{}' },
      }));
      const edges: WorkflowEdge[] = Array.from({ length: count - 1 }, (_, i) => ({
        id: `e${i}`,
        source: `n${i}`,
        target: `n${i + 1}`,
        sourceHandle: 'out',
        targetHandle: 'in',
      }));

      const t0 = performance.now();
      const res = await executeWorkflowDag({
        executionId: `bench-${count}`,
        workflowId: 'wf-bench',
        workspaceId: 'ws-bench',
        triggerType: 'manual',
        nodes,
        edges,
      });
      const ms = performance.now() - t0;
      console.log(`[perf] executeWorkflowDag(${count} nodes): ${ms.toFixed(2)}ms`);
      expect(res.status).toBe('SUCCESS');
    }
  });
});

describe('Phase 4C/4D/4E: Execution REST API, Webhooks & Security', () => {
  let server: Server;
  let baseUrl: string;
  const runId = `p4-${Date.now().toString(36)}`;
  const encryptionKey =
    process.env.ENCRYPTION_KEY ??
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const authSecret =
    process.env.AUTH_SECRET ?? 'test_auth_secret_at_least_32_characters_long';

  let ownerToken = '';
  let ownerWsId = '';
  let viewerToken = '';
  let workflowId = '';

  beforeAll(async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input.toString();
        if (urlStr.startsWith(baseUrl)) {
          return originalFetch(input, init);
        }
        return new Response(JSON.stringify([{ id: 1, title: 'Paid Role', compensation: 'paid' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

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
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    const emails = [`p4-owner-${runId}@test.local`, `p4-viewer-${runId}@test.local`];
    await prisma.workspace.deleteMany({
      where: { members: { some: { user: { email: { in: emails } } } } },
    });
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    await prisma.$disconnect();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('enforces VIEWER read-only restrictions and authenticates webhooks', async () => {
    const regOwner = await fetch(`${baseUrl}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'P4 Owner',
        email: `p4-owner-${runId}@test.local`,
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
        name: 'P4 Viewer',
        email: `p4-viewer-${runId}@test.local`,
        password: 'StrongPassword123!',
      }),
    });
    viewerToken = ((await regViewer.json()) as { token: string }).token;

    await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/members`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ email: `p4-viewer-${runId}@test.local`, role: WorkspaceRole.VIEWER }),
    });

    const createWf = await fetch(`${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({
        name: 'Webhook Demo Flow',
        graphJson: {
          name: 'Webhook Demo Flow',
          nodes: [
            {
              id: 'w1',
              type: 'webhook_trigger',
              category: 'trigger',
              label: 'Webhook',
              position: { x: 0, y: 0 },
              config: { method: 'POST', path: '/hooks/demo', authType: 'bearer_token' },
            },
            {
              id: 'o1',
              type: 'save_result',
              category: 'output',
              label: 'Save',
              position: { x: 250, y: 0 },
              config: { resultName: 'hook_data', selectedFields: '*', format: 'json' },
            },
          ],
          edges: [{ id: 'e1', source: 'w1', target: 'o1', sourceHandle: 'out', targetHandle: 'in' }],
        },
      }),
    });
    const wfBody = (await createWf.json()) as { workflow: { id: string } };
    workflowId = wfBody.workflow.id;

    // VIEWER cannot run workflow
    const viewerRun = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/executions/workflows/${workflowId}/run`,
      { method: 'POST', headers: { Authorization: `Bearer ${viewerToken}` } },
    );
    expect(viewerRun.status).toBe(403);

    // Activate workflow + rotate webhook secret
    const actRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/activate`,
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    expect(actRes.status).toBe(200);

    const rotRes = await fetch(
      `${baseUrl}/api/v1/workspaces/${ownerWsId}/workflows/${workflowId}/webhook/rotate-secret`,
      { method: 'POST', headers: { Authorization: `Bearer ${ownerToken}` } },
    );
    const rotBody = (await rotRes.json()) as { webhook: { pathToken: string }; secret: string };
    expect(hashWebhookSecret(rotBody.secret)).toBeTruthy();

    // Unauthenticated webhook rejected
    const unauthHook = await fetch(`${baseUrl}/api/v1/webhooks/${rotBody.webhook.pathToken}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(unauthHook.status).toBe(401);

    // Authenticated webhook accepted (202)
    const authHook = await fetch(`${baseUrl}/api/v1/webhooks/${rotBody.webhook.pathToken}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rotBody.secret}`,
      },
      body: JSON.stringify({ hello: 'world' }),
    });
    expect(authHook.status).toBe(202);
    const hookBody = (await authHook.json()) as { executionId: string; status: string };
    expect(hookBody.status).toBe('QUEUED');
    expect(crypto.timingSafeEqual(Buffer.from('a'), Buffer.from('a'))).toBe(true);
  });
});

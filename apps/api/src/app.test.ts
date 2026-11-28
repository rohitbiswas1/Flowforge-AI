import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { APP_INFO } from '@flowforge/shared';
import { createApp } from './app.js';

describe('API Foundation Endpoints', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = createApp({
      NODE_ENV: 'test',
      API_PORT: 0,
      CORS_ORIGIN: 'http://localhost:3000',
      LOG_LEVEL: 'error',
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /health returns ok status and service metadata', async () => {
    const res = await fetch(`${baseUrl}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status: string; service: string; version: string };
    expect(body.status).toBe('ok');
    expect(body.service).toBe('flowforge-api');
    expect(body.version).toBe(APP_INFO.version);
  });

  it('GET /api/v1/info returns FlowForge AI metadata', async () => {
    const res = await fetch(`${baseUrl}/api/v1/info`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; tagline: string; environment: string };
    expect(body.name).toBe('FlowForge AI');
    expect(body.tagline).toBe('Automate Anything. Code Nothing.');
    expect(body.environment).toBe('test');
  });
});

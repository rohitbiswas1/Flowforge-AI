import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { loadEnv, validateEnv } from './config/env.js';

describe('Phase 8: Security Hardening, Production Env & Readiness Probes', () => {
  const env = loadEnv();
  const app = createApp(env);
  let server: Server;
  let baseUrl = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('rejects insecure defaults in NODE_ENV=production and accepts hardened production config', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@db:5432/flowforge',
        REDIS_URL: 'redis://redis:6379',
      }),
    ).toThrow();

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://u:p@db:5432/flowforge',
        REDIS_URL: 'redis://redis:6379',
        AUTH_SECRET: 'a'.repeat(64),
        ENCRYPTION_KEY: 'b'.repeat(64),
        API_URL: 'http://insecure.example.com',
        CORS_ORIGIN: 'https://app.example.com',
      }),
    ).toThrow(/https:\/\//i);

    const validProd = validateEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://u:p@db:5432/flowforge',
      REDIS_URL: 'redis://redis:6379',
      AUTH_SECRET: 'c'.repeat(64),
      ENCRYPTION_KEY: 'd'.repeat(64),
      API_URL: 'https://flowforge.example.com',
      CORS_ORIGIN: 'https://flowforge.example.com',
    });
    expect(validProd.NODE_ENV).toBe('production');
  });

  it('exposes /health, /health/ready (DB + Redis), and Helmet security headers', async () => {
    const healthRes = await fetch(`${baseUrl}/health`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');

    const readyRes = await fetch(`${baseUrl}/health/ready`);
    expect(readyRes.status).toBe(200);
    const body = (await readyRes.json()) as {
      status: string;
      checks: { postgres: string; redis: string };
    };
    expect(body.status).toBe('ready');
    expect(body.checks).toEqual({ postgres: 'ok', redis: 'ok' });
  });
});

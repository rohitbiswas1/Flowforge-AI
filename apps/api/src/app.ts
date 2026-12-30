import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { APP_INFO } from '@flowforge/shared';
import { prisma } from '@flowforge/database';
import { getAppBaseUrl, type AppEnv } from './config/env.js';
import { createRedisConnection } from './queue/redis.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { errorHandler } from './middleware/error.js';
import { createAuthRouter } from './routes/auth.js';
import { createWorkspacesRouter } from './routes/workspaces.js';
import { createWorkflowsRouter } from './routes/workflows.js';
import { createTemplatesRouter } from './routes/templates.js';
import { createCredentialsRouter } from './routes/credentials.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createExecutionsRouter } from './routes/executions.js';
import { createDashboardRouter } from './routes/dashboard.js';
import { createWebhooksRouter } from './routes/webhooks.js';
import { createAiRouter } from './routes/ai.js';
import { createOAuthCallbackRouter, createOAuthWorkspaceRouter } from './routes/oauth.js';
import { createAccountEmailRouter } from './routes/account-email.js';
import { createDoctorRouter } from './routes/doctor.js';
import { createNotificationsRouter } from './routes/notifications.js';
import { createAdminRouter } from './routes/admin.js';

export function createApp(env: AppEnv): Express {
  const app = express();
  app.set('trust proxy', 1);

  app.use(helmet());
  const allowedOrigins = Array.from(new Set([env.CORS_ORIGIN, getAppBaseUrl(env)]));
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const globalLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: env.NODE_ENV === 'test' ? 2000 : 200,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.use('/api', globalLimiter);

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'flowforge-api',
      version: APP_INFO.version,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.get('/health/ready', async (_req, res) => {
    const checks: { postgres: 'ok' | 'error'; redis: 'ok' | 'error' } = {
      postgres: 'error',
      redis: 'error',
    };
    try {
      await prisma.$queryRaw`SELECT 1`;
      checks.postgres = 'ok';
    } catch {
      checks.postgres = 'error';
    }
    const redis = createRedisConnection('health', true);
    try {
      await redis.connect();
      const pong = await redis.ping();
      if (pong === 'PONG') checks.redis = 'ok';
    } catch {
      checks.redis = 'error';
    } finally {
      await redis.quit().catch(() => {});
    }
    const ready = checks.postgres === 'ok' && checks.redis === 'ok';
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      service: 'flowforge-api',
      version: APP_INFO.version,
      checks,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/v1/info', (_req, res) => {
    res.json({
      name: APP_INFO.name,
      tagline: APP_INFO.tagline,
      version: APP_INFO.version,
      environment: env.NODE_ENV,
    });
  });

  const requireAuth = createAuthMiddleware(env.AUTH_SECRET);

  app.use('/api/v1/auth', createAuthRouter(env.AUTH_SECRET, requireAuth, env));
  app.use('/api/v1/auth', createAccountEmailRouter(env, requireAuth));
  app.use('/api/v1/workspaces', createWorkspacesRouter(requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/workflows', createWorkflowsRouter(requireAuth, env));
  app.use('/api/v1/workspaces/:workspaceId/credentials', createCredentialsRouter(env, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/integrations', createIntegrationsRouter(env, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/oauth', createOAuthWorkspaceRouter(env, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/executions', createExecutionsRouter(env.ENCRYPTION_KEY, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/dashboard', createDashboardRouter(requireAuth, env));
  app.use('/api/v1/workspaces/:workspaceId/ai', createAiRouter(env, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/doctor', createDoctorRouter(env, requireAuth));
  app.use('/api/v1/workspaces/:workspaceId/notifications', createNotificationsRouter(requireAuth));
  app.use('/api/v1/oauth', createOAuthCallbackRouter(env));
  app.use('/api/v1/templates', createTemplatesRouter(requireAuth));
  app.use('/api/v1/webhooks', createWebhooksRouter());
  app.use('/api/v1/admin', createAdminRouter(env));

  app.use(errorHandler);

  return app;
}

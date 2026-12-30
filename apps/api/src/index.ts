import { prisma } from '@flowforge/database';
import { createApp } from './app.js';
import { loadEnv } from './config/env.js';
import { closeQueueResources } from './queue/execution-queue.js';
import { executionEventBus } from './queue/events.js';
import { startExecutionWorker, stopExecutionWorker } from './queue/worker.js';
import { auditActiveWorkflows } from './services/workflow-audit.js';

const env = loadEnv();
const app = createApp(env);

const server = app.listen(env.API_PORT, () => {
  console.log(`[flowforge-api] listening on http://localhost:${env.API_PORT} (${env.NODE_ENV})`);
  auditActiveWorkflows({ env, force: true }).catch((err) => {
    console.warn('[flowforge-api] startup active-workflow audit warning:', (err as Error)?.message ?? err);
  });
});

if (process.env.RUN_WORKER_IN_PROCESS === 'true') {
  startExecutionWorker(env.ENCRYPTION_KEY);
}

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[flowforge-api] received ${signal}, shutting down gracefully...`);
  const forceTimer = setTimeout(() => {
    console.error('[flowforge-api] graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10_000);
  forceTimer.unref();

  await stopExecutionWorker().catch(() => {});
  await closeQueueResources().catch(() => {});
  await executionEventBus.close().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

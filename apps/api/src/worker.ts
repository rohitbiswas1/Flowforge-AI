import { prisma } from '@flowforge/database';
import { loadEnv } from './config/env.js';
import { closeQueueResources } from './queue/execution-queue.js';
import { executionEventBus } from './queue/events.js';
import { startExecutionWorker, stopExecutionWorker } from './queue/worker.js';

const env = loadEnv();
startExecutionWorker(env.ENCRYPTION_KEY);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[flowforge-worker] received ${signal}, shutting down...`);
  const forceTimer = setTimeout(() => process.exit(1), 10_000);
  forceTimer.unref();

  await stopExecutionWorker().catch(() => {});
  await closeQueueResources().catch(() => {});
  await executionEventBus.close().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

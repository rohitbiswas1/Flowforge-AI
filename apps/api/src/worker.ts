import { loadEnv } from './config/env.js';
import { closeQueueResources } from './queue/execution-queue.js';
import { executionEventBus } from './queue/events.js';
import { startExecutionWorker, stopExecutionWorker } from './queue/worker.js';

const env = loadEnv();
startExecutionWorker(env.ENCRYPTION_KEY);

async function shutdown(signal: string) {
  console.log(`[flowforge-worker] received ${signal}, shutting down...`);
  await stopExecutionWorker();
  await closeQueueResources();
  await executionEventBus.close();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

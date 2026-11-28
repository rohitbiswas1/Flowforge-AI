import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { ExecutionStatus, prisma } from '@flowforge/database';
import { createRedisConnection } from './redis.js';

export const EXECUTION_QUEUE_NAME = 'flowforge-executions';
export const CANCEL_CHANNEL = 'flowforge:cancel';

export interface ExecutionJobData {
  executionId: string;
}

let queueInstance: Queue<ExecutionJobData> | null = null;
let queueConn: Redis | null = null;
let cancelPub: Redis | null = null;

export function getExecutionQueue(): Queue<ExecutionJobData> {
  if (!queueInstance) {
    queueConn = createRedisConnection('bullmq-queue');
    queueInstance = new Queue<ExecutionJobData>(EXECUTION_QUEUE_NAME, {
      connection: queueConn,
      defaultJobOptions: {
        attempts: 1, // Node-level retries are managed inside the DAG runner
        removeOnComplete: { count: 200, age: 3600 },
        removeOnFail: { count: 500, age: 86400 },
      },
    });
  }
  return queueInstance;
}

export async function enqueueExecutionJob(
  executionId: string,
  options: { priority?: number; delayMs?: number } = {},
): Promise<boolean> {
  try {
    const queue = getExecutionQueue();
    await queue.add(
      'run-workflow',
      { executionId },
      {
        jobId: executionId, // Prevents duplicate job processing
        priority: options.priority ?? 5,
        delay: options.delayMs ?? 0,
      },
    );
    await prisma.execution.update({
      where: { id: executionId },
      data: { outboxEnqueuedAt: new Date() },
    });
    return true;
  } catch (err) {
    console.warn(`[flowforge-queue] failed to enqueue ${executionId}:`, (err as Error).message);
    return false;
  }
}

export async function signalExecutionCancel(executionId: string): Promise<void> {
  try {
    if (!cancelPub) {
      cancelPub = createRedisConnection('cancel-pub');
      await cancelPub.connect().catch(() => {});
    }
    if (cancelPub.status === 'ready') {
      await cancelPub.set(`flowforge:cancel:${executionId}`, '1', 'EX', 3600);
      await cancelPub.publish(CANCEL_CHANNEL, executionId);
    }
  } catch {
    // DB status CANCELLED is also checked by worker
  }
}

export async function reconcileExecutions(): Promise<{
  recoveredRunning: number;
  reEnqueued: number;
}> {
  // 1. Mark orphaned RUNNING executions as FAILED if no worker holds them on startup
  const staleRunning = await prisma.execution.updateMany({
    where: {
      status: ExecutionStatus.RUNNING,
      startedAt: { lt: new Date(Date.now() - 10 * 60 * 1000) },
    },
    data: {
      status: ExecutionStatus.FAILED,
      finishedAt: new Date(),
      errorMessage: 'Execution interrupted after worker restart or timeout.',
    },
  });

  // 2. Outbox reconciliation: re-enqueue QUEUED executions missing outboxEnqueuedAt
  const pendingOutbox = await prisma.execution.findMany({
    where: {
      status: ExecutionStatus.QUEUED,
      outboxEnqueuedAt: null,
    },
    select: { id: true },
    take: 25,
  });

  let reEnqueued = 0;
  for (const item of pendingOutbox) {
    const ok = await enqueueExecutionJob(item.id);
    if (ok) reEnqueued++;
  }

  return { recoveredRunning: staleRunning.count, reEnqueued };
}

export async function getQueueHealth() {
  try {
    const queue = getExecutionQueue();
    const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
    return { available: true, counts };
  } catch {
    return { available: false, counts: null };
  }
}

export async function closeQueueResources(): Promise<void> {
  await queueInstance?.close();
  queueConn?.disconnect();
  cancelPub?.disconnect();
  queueInstance = null;
  queueConn = null;
  cancelPub = null;
}

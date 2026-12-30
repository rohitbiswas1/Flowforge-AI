import { CronExpressionParser } from 'cron-parser';
import { prisma } from '@flowforge/database';
import { normalizeTimezone, type WorkflowNode } from '@flowforge/shared';
import { getExecutionQueue } from './execution-queue.js';

export function computeNextRunAt(cronExpression: string, timezone = 'UTC'): Date {
  const safeTz = normalizeTimezone(timezone, 'UTC');
  const interval = CronExpressionParser.parse(cronExpression, { tz: safeTz });
  return interval.next().toDate();
}

export async function syncWorkflowSchedules(
  workflowId: string,
  workspaceId: string,
  nodes: WorkflowNode[],
  active: boolean,
): Promise<void> {
  const scheduleNodes = nodes.filter((n) => n.type === 'schedule_trigger');

  // Remove existing schedules for this workflow first to prevent duplicates
  const existing = await prisma.schedule.findMany({ where: { workflowId } });
  const queue = getExecutionQueue();

  for (const sched of existing) {
    try {
      await queue.removeJobScheduler(`sched:${sched.id}`);
    } catch {
      // Redis may be unavailable in unit tests
    }
  }

  await prisma.schedule.deleteMany({ where: { workflowId } });

  if (!active || scheduleNodes.length === 0) {
    return;
  }

  for (const node of scheduleNodes) {
    const cron = String((node.config as Record<string, unknown>)?.cron ?? '0 8 * * *');
    const timezone = normalizeTimezone(
      String((node.config as Record<string, unknown>)?.timezone ?? 'UTC'),
      'UTC',
    );
    const nextRunAt = computeNextRunAt(cron, timezone);

    const created = await prisma.schedule.create({
      data: {
        workspaceId,
        workflowId,
        cronExpression: cron,
        timezone,
        enabled: true,
        nextRunAt,
      },
    });

    try {
      await queue.upsertJobScheduler(
        `sched:${created.id}`,
        { pattern: cron, tz: timezone },
        {
          name: 'scheduled-trigger',
          data: { executionId: `sched:${created.id}` },
        },
      );
    } catch {
      // Graceful fallback if Redis is down
    }
  }
}

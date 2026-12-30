-- Idempotent migration adding Execution.isSimulation and Notification table/indexes
ALTER TABLE "Execution" ADD COLUMN IF NOT EXISTS "isSimulation" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS "Notification" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "workflowId" UUID,
    "executionId" UUID,
    "type" TEXT NOT NULL DEFAULT 'EXECUTION_FAILED',
    "severity" TEXT NOT NULL DEFAULT 'error',
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "metadata" JSONB,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Notification_workspaceId_createdAt_idx" ON "Notification"("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_workspaceId_readAt_idx" ON "Notification"("workspaceId", "readAt");
CREATE INDEX IF NOT EXISTS "Execution_workspaceId_isSimulation_startedAt_idx" ON "Execution"("workspaceId", "isSimulation", "startedAt");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Notification_workspaceId_fkey') THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Notification_workflowId_fkey') THEN
    ALTER TABLE "Notification" ADD CONSTRAINT "Notification_workflowId_fkey" FOREIGN KEY ("workflowId") REFERENCES "Workflow"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

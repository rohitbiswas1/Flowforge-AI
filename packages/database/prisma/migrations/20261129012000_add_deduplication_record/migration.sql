-- CreateTable
CREATE TABLE "DeduplicationRecord" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "uniqueKey" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeduplicationRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeduplicationRecord_workspaceId_scopeKey_idx" ON "DeduplicationRecord"("workspaceId", "scopeKey");

-- CreateIndex
CREATE UNIQUE INDEX "DeduplicationRecord_workspaceId_scopeKey_uniqueKey_key" ON "DeduplicationRecord"("workspaceId", "scopeKey", "uniqueKey");


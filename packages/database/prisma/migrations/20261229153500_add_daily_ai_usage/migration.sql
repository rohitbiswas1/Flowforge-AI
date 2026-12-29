-- CreateTable
CREATE TABLE "DailyAiUsage" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "usageDate" TEXT NOT NULL,
    "generationCount" INTEGER NOT NULL DEFAULT 0,
    "nodeRunCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyAiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyAiUsage_usageDate_idx" ON "DailyAiUsage"("usageDate");

-- CreateIndex
CREATE UNIQUE INDEX "DailyAiUsage_userId_usageDate_key" ON "DailyAiUsage"("userId", "usageDate");

-- AddForeignKey
ALTER TABLE "DailyAiUsage" ADD CONSTRAINT "DailyAiUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

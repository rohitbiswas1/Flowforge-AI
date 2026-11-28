-- AlterTable
ALTER TABLE "Workflow" ADD COLUMN     "draftGraphJson" JSONB,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "viewportJson" JSONB;

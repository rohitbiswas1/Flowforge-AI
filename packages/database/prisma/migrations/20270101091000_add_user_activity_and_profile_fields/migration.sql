-- Add user activity, attribution, plan, and test-flag fields (idempotent)
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "lastActiveAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupSource" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupReferrer" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupUtmSource" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupUtmMedium" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "signupUtmCampaign" TEXT;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "plan" TEXT NOT NULL DEFAULT 'free';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "planStatus" TEXT NOT NULL DEFAULT 'active';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "planRenewsAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isTestAccount" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "User_lastActiveAt_idx" ON "User"("lastActiveAt");

CREATE TABLE IF NOT EXISTS "UserActivityEvent" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "eventType" TEXT NOT NULL,
    "provider" TEXT,
    "deviceType" TEXT,
    "os" TEXT,
    "browser" TEXT,
    "ipHash" TEXT,
    "ipPrefix" TEXT,
    "city" TEXT,
    "country" TEXT,
    "timezone" TEXT,
    "language" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserActivityEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "UserActivityEvent_userId_createdAt_idx" ON "UserActivityEvent"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "UserActivityEvent_createdAt_idx" ON "UserActivityEvent"("createdAt");

DO $$ BEGIN
  ALTER TABLE "UserActivityEvent"
    ADD CONSTRAINT "UserActivityEvent_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- Flag obvious test / example.com accounts
UPDATE "User"
SET "isTestAccount" = true
WHERE "isTestAccount" = false
  AND ("email" ~* '(@example\.com|\.local|\.test)$');

-- Backfill lastLoginAt, lastActiveAt, loginCount, and lastLoginProvider for existing active users
WITH derived AS (
  SELECT
    u."id" AS user_id,
    COALESCE(
      (SELECT MAX(al."createdAt") FROM "AuditLog" al WHERE al."userId" = u."id"),
      (SELECT MAX(w."updatedAt") FROM "Workflow" w WHERE w."createdById" = u."id"),
      (SELECT MAX(c."updatedAt") FROM "Credential" c WHERE c."createdById" = u."id"),
      (SELECT MAX(e."startedAt") FROM "Execution" e WHERE e."triggeredById" = u."id"),
      (SELECT MAX(s."expires") - INTERVAL '30 days' FROM "Session" s WHERE s."userId" = u."id"),
      CASE WHEN EXISTS (SELECT 1 FROM "Account" a WHERE a."userId" = u."id") THEN u."updatedAt" ELSE NULL END
    ) AS derived_ts,
    COALESCE(
      (SELECT a."provider" FROM "Account" a WHERE a."userId" = u."id" ORDER BY a."id" ASC LIMIT 1),
      CASE WHEN u."passwordHash" IS NOT NULL THEN 'email' ELSE NULL END
    ) AS derived_provider
  FROM "User" u
  WHERE u."lastLoginAt" IS NULL
    AND (
      EXISTS (SELECT 1 FROM "Account" a WHERE a."userId" = u."id")
      OR EXISTS (SELECT 1 FROM "Session" s WHERE s."userId" = u."id")
      OR EXISTS (SELECT 1 FROM "Workflow" w WHERE w."createdById" = u."id")
      OR EXISTS (SELECT 1 FROM "Credential" c WHERE c."createdById" = u."id")
      OR EXISTS (SELECT 1 FROM "AuditLog" al WHERE al."userId" = u."id" AND al."action" <> 'auth.register')
    )
)
UPDATE "User" u
SET
  "lastLoginAt" = COALESCE(u."lastLoginAt", d.derived_ts, u."createdAt"),
  "lastActiveAt" = COALESCE(u."lastActiveAt", d.derived_ts, u."lastLoginAt", u."createdAt"),
  "loginCount" = GREATEST(u."loginCount", 1),
  "lastLoginProvider" = COALESCE(u."lastLoginProvider", d.derived_provider, 'email')
FROM derived d
WHERE u."id" = d.user_id;

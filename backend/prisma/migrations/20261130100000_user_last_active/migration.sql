-- Inactivity win-back: record when an account last used the app.
-- Existing accounts start at "now" so nobody is messaged as inactive until they have genuinely been quiet for the full window.

ALTER TYPE "AutomationTrigger" ADD VALUE IF NOT EXISTS 'INACTIVE_USER';

ALTER TABLE "users" ADD COLUMN "lastActiveAt" TIMESTAMP(3);
UPDATE "users" SET "lastActiveAt" = NOW();
CREATE INDEX "users_role_lastActiveAt_idx" ON "users"("role", "lastActiveAt");

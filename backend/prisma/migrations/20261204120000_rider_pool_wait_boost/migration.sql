-- Rider job pool: jobs waiting for a rider longer than this jump above nearer ones. 0 = off.
ALTER TABLE "platform_settings" ADD COLUMN "riderPoolWaitBoostMinutes" INTEGER NOT NULL DEFAULT 8;

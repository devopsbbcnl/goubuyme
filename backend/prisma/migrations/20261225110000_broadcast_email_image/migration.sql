-- A broadcast email can open with a picture (e.g. a greeting card), 2026-12-25.
-- Additive only: existing broadcasts have none.
ALTER TABLE "broadcasts" ADD COLUMN "emailImageUrl" TEXT;

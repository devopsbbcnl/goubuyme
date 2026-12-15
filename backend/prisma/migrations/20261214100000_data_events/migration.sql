-- CreateEnum
CREATE TYPE "DataClass" AS ENUM ('ACTUAL', 'MEASURED', 'VERIFIED', 'REPORTED', 'ESTIMATED', 'PREDICTED', 'EXTERNAL', 'UNVERIFIED');

-- CreateTable
CREATE TABLE "data_events" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actorId" TEXT,
    "actorType" TEXT NOT NULL,
    "customerId" TEXT,
    "vendorId" TEXT,
    "riderId" TEXT,
    "entityType" TEXT,
    "entityId" TEXT,
    "sourceModule" TEXT NOT NULL,
    "status" TEXT,
    "state" TEXT,
    "city" TEXT,
    "classification" "DataClass" NOT NULL DEFAULT 'ACTUAL',
    "properties" JSONB,
    "backfilled" BOOLEAN NOT NULL DEFAULT false,
    "dedupeKey" TEXT NOT NULL,

    CONSTRAINT "data_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_collection_runs" (
    "id" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "scanned" INTEGER NOT NULL DEFAULT 0,
    "inserted" INTEGER NOT NULL DEFAULT 0,
    "bySource" JSONB,
    "error" TEXT,
    "startedById" TEXT,

    CONSTRAINT "data_collection_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "data_events_dedupeKey_key" ON "data_events"("dedupeKey");

-- CreateIndex
CREATE INDEX "data_events_name_occurredAt_idx" ON "data_events"("name", "occurredAt");

-- CreateIndex
CREATE INDEX "data_events_customerId_occurredAt_idx" ON "data_events"("customerId", "occurredAt");

-- CreateIndex
CREATE INDEX "data_events_vendorId_occurredAt_idx" ON "data_events"("vendorId", "occurredAt");

-- CreateIndex
CREATE INDEX "data_events_entityType_entityId_idx" ON "data_events"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "data_events_occurredAt_idx" ON "data_events"("occurredAt");

-- CreateIndex
CREATE INDEX "data_collection_runs_startedAt_idx" ON "data_collection_runs"("startedAt");


-- CreateEnum
CREATE TYPE "PredictionKind" AS ENUM ('REORDER', 'CHURN', 'STOCKOUT', 'DEMAND_ORDERS');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('OPEN', 'RESOLVED', 'EXPIRED');

-- CreateTable
CREATE TABLE "predictions" (
    "id" TEXT NOT NULL,
    "kind" "PredictionKind" NOT NULL,
    "modelVersion" TEXT NOT NULL,
    "subjectType" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "forecastAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "predictedValue" DOUBLE PRECISION NOT NULL,
    "predictedDate" TIMESTAMP(3),
    "lowValue" DOUBLE PRECISION,
    "highValue" DOUBLE PRECISION,
    "confidence" DOUBLE PRECISION,
    "inputs" JSONB,
    "status" "PredictionStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedAt" TIMESTAMP(3),
    "actualValue" DOUBLE PRECISION,
    "actualDate" TIMESTAMP(3),
    "error" DOUBLE PRECISION,
    "dedupeKey" TEXT NOT NULL,

    CONSTRAINT "predictions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "predictions_dedupeKey_key" ON "predictions"("dedupeKey");

-- CreateIndex
CREATE INDEX "predictions_kind_status_idx" ON "predictions"("kind", "status");

-- CreateIndex
CREATE INDEX "predictions_kind_modelVersion_status_idx" ON "predictions"("kind", "modelVersion", "status");

-- CreateIndex
CREATE INDEX "predictions_subjectType_subjectId_idx" ON "predictions"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "predictions_forecastAt_idx" ON "predictions"("forecastAt");


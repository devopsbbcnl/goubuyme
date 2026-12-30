-- Instant payouts (2026-12-30). Each transfer carries our own reference, so a request that timed
-- out can be checked with Paystack and re-sent without ever paying twice. Additive only.

-- AlterTable
ALTER TABLE "payout_batches" ADD COLUMN "reference" TEXT;
ALTER TABLE "payout_batches" ADD COLUMN "recipientCode" TEXT;
ALTER TABLE "payout_batches" ADD COLUMN "initiatedById" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "payout_batches_reference_key" ON "payout_batches"("reference");

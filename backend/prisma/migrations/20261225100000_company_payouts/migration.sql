-- Logistics companies own the payout account for their fleet (2026-12-25).
-- A rider's earning records the fleet they were in when they delivered; those
-- earnings are paid into the company's account and the company pays its riders.
-- Additive only. Earnings that already exist are not backfilled: they keep
-- going to the rider, as they were promised when earned.

-- AlterTable
ALTER TABLE "payout_accounts" ADD COLUMN "companyId" TEXT;

-- AlterTable
ALTER TABLE "earnings" ADD COLUMN "companyId" TEXT;

-- AlterTable
ALTER TABLE "payout_batches" ADD COLUMN "companyId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "payout_accounts_companyId_key" ON "payout_accounts"("companyId");

-- CreateIndex
CREATE INDEX "earnings_companyId_idx" ON "earnings"("companyId");

-- CreateIndex
CREATE INDEX "payout_batches_companyId_idx" ON "payout_batches"("companyId");

-- AddForeignKey
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "logistics_companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "earnings" ADD CONSTRAINT "earnings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "logistics_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "logistics_companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

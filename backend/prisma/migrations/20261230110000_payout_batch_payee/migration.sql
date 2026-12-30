-- Who a transfer paid and into which account, kept on the transfer itself.
ALTER TABLE "payout_batches"
  ADD COLUMN "payeeKey" TEXT,
  ADD COLUMN "payeeName" TEXT,
  ADD COLUMN "bankName" TEXT,
  ADD COLUMN "accountNumber" TEXT,
  ADD COLUMN "accountName" TEXT;

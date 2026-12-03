ALTER TABLE "invoice_line_item" ALTER COLUMN "variancePercent" SET DATA TYPE DECIMAL(9,2);

ALTER TABLE "invoice_price_variance" ALTER COLUMN "variancePercent" SET DATA TYPE DECIMAL(9,2);

ALTER TABLE "invoice_line_item"
  ADD COLUMN IF NOT EXISTS "uom" TEXT,
  ADD COLUMN IF NOT EXISTS "pricingContractId" TEXT,
  ADD COLUMN IF NOT EXISTS "varianceAmount" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "poExcessQuantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "poExcessAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "validationFlags" TEXT[] DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "invoice"
  ADD COLUMN IF NOT EXISTS "statedTotal" DECIMAL(14,2),
  ADD COLUMN IF NOT EXISTS "validationFlags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "validatedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);

CREATE INDEX IF NOT EXISTS "invoice_line_item_pricingContractId_idx" ON "invoice_line_item"("pricingContractId");

CREATE INDEX IF NOT EXISTS "invoice_purchaseOrderId_idx" ON "invoice"("purchaseOrderId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_line_item_pricingContractId_fkey'
  ) THEN
    ALTER TABLE "invoice_line_item"
      ADD CONSTRAINT "invoice_line_item_pricingContractId_fkey"
      FOREIGN KEY ("pricingContractId") REFERENCES "contract"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "invoice"
  ADD COLUMN IF NOT EXISTS "disputeResolutionNote" TEXT,
  ADD COLUMN IF NOT EXISTS "duplicateOfId" TEXT;

CREATE INDEX IF NOT EXISTS "invoice_duplicateOfId_idx" ON "invoice"("duplicateOfId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'invoice_duplicateOfId_fkey'
  ) THEN
    ALTER TABLE "invoice"
      ADD CONSTRAINT "invoice_duplicateOfId_fkey"
      FOREIGN KEY ("duplicateOfId") REFERENCES "invoice"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

UPDATE "invoice"
SET
  "disputeResolutionNote" = substring("disputeNote" from position(E'\nResolution: ' in "disputeNote") + 13),
  "disputeNote" = NULLIF(btrim(substring("disputeNote" from 1 for position(E'\nResolution: ' in "disputeNote") - 1)), '')
WHERE "disputeResolutionNote" IS NULL
  AND position(E'\nResolution: ' in "disputeNote") > 0;

UPDATE "invoice"
SET
  "disputeResolutionNote" = substring("disputeNote" from 13),
  "disputeNote" = NULL
WHERE "disputeResolutionNote" IS NULL
  AND "disputeNote" LIKE 'Resolution: %';

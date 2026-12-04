ALTER TABLE "dividend_proposal" ADD COLUMN "vendorDivisionId" TEXT;

ALTER TABLE "payor_volume_dataset" ADD COLUMN "vendorDivisionId" TEXT;

ALTER TABLE "proforma_statement" ADD COLUMN "vendorDivisionId" TEXT;

DROP INDEX "payor_volume_dataset_vendorId_facilityKey_key";

DROP INDEX "proforma_statement_vendorId_facilityKey_key";

CREATE UNIQUE INDEX "payor_volume_dataset_vendorId_vendorDivisionId_facilityKey_key" ON "payor_volume_dataset"("vendorId", "vendorDivisionId", "facilityKey") NULLS NOT DISTINCT;

CREATE UNIQUE INDEX "proforma_statement_vendorId_vendorDivisionId_facilityKey_key" ON "proforma_statement"("vendorId", "vendorDivisionId", "facilityKey") NULLS NOT DISTINCT;

CREATE INDEX "dividend_proposal_vendorDivisionId_idx" ON "dividend_proposal"("vendorDivisionId");

CREATE INDEX "payor_volume_dataset_vendorDivisionId_idx" ON "payor_volume_dataset"("vendorDivisionId");

CREATE INDEX "proforma_statement_vendorDivisionId_idx" ON "proforma_statement"("vendorDivisionId");

ALTER TABLE "dividend_proposal" ADD CONSTRAINT "dividend_proposal_vendorDivisionId_fkey" FOREIGN KEY ("vendorDivisionId") REFERENCES "vendor_division"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "payor_volume_dataset" ADD CONSTRAINT "payor_volume_dataset_vendorDivisionId_fkey" FOREIGN KEY ("vendorDivisionId") REFERENCES "vendor_division"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "proforma_statement" ADD CONSTRAINT "proforma_statement_vendorDivisionId_fkey" FOREIGN KEY ("vendorDivisionId") REFERENCES "vendor_division"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

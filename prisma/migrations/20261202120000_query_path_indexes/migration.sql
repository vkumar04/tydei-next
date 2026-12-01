CREATE INDEX IF NOT EXISTS "cog_record_facilityId_vendorId_transactionDate_idx" ON "cog_record"("facilityId", "vendorId", "transactionDate");

CREATE INDEX IF NOT EXISTS "cog_record_vendorId_transactionDate_idx" ON "cog_record"("vendorId", "transactionDate");

CREATE INDEX IF NOT EXISTS "contract_term_product_termId_idx" ON "contract_term_product"("termId");

CREATE INDEX IF NOT EXISTS "contract_facility_facilityId_idx" ON "contract_facility"("facilityId");

CREATE INDEX IF NOT EXISTS "session_userId_idx" ON "session"("userId");

CREATE INDEX IF NOT EXISTS "account_userId_idx" ON "account"("userId");

CREATE INDEX IF NOT EXISTS "member_organizationId_idx" ON "member"("organizationId");

CREATE INDEX IF NOT EXISTS "member_userId_idx" ON "member"("userId");

CREATE INDEX IF NOT EXISTS "po_line_item_purchaseOrderId_idx" ON "po_line_item"("purchaseOrderId");

CREATE INDEX IF NOT EXISTS "invoice_line_item_invoiceId_idx" ON "invoice_line_item"("invoiceId");

CREATE INDEX IF NOT EXISTS "case_procedure_caseId_idx" ON "case_procedure"("caseId");

CREATE INDEX IF NOT EXISTS "contract_term_procedure_termId_idx" ON "contract_term_procedure"("termId");

CREATE INDEX IF NOT EXISTS "contract_product_category_productCategoryId_idx" ON "contract_product_category"("productCategoryId");

CREATE INDEX IF NOT EXISTS "payment_contractId_idx" ON "payment"("contractId");

CREATE INDEX IF NOT EXISTS "credit_contractId_idx" ON "credit"("contractId");

CREATE INDEX IF NOT EXISTS "rebate_periodId_idx" ON "rebate"("periodId");

DROP INDEX IF EXISTS "cog_record_facilityId_idx";

DROP INDEX IF EXISTS "cog_record_vendorId_idx";

DROP INDEX IF EXISTS "cog_record_contractId_idx";

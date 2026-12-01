LOCK TABLE "contract_pricing" IN SHARE ROW EXCLUSIVE MODE;

DELETE FROM "contract_pricing" a
USING "contract_pricing" b
WHERE a."contractId" = b."contractId"
  AND a."vendorItemNo" = b."vendorItemNo"
  AND (a."createdAt" < b."createdAt" OR (a."createdAt" = b."createdAt" AND a."id" < b."id"));

CREATE UNIQUE INDEX IF NOT EXISTS "contract_pricing_contractId_vendorItemNo_key" ON "contract_pricing"("contractId", "vendorItemNo");

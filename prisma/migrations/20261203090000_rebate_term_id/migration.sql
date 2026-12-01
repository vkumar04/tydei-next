ALTER TABLE "rebate" ADD COLUMN IF NOT EXISTS "termId" TEXT;

CREATE INDEX IF NOT EXISTS "rebate_termId_idx" ON "rebate"("termId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rebate_termId_fkey') THEN
    ALTER TABLE "rebate" ADD CONSTRAINT "rebate_termId_fkey" FOREIGN KEY ("termId") REFERENCES "contract_term"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

UPDATE "rebate" r
SET "termId" = t."id"
FROM "contract_term" t
WHERE r."termId" IS NULL
  AND r."notes" ~ '^\[auto-[a-z-]+\] term:'
  AND t."contractId" = r."contractId"
  AND t."id" = substring(r."notes" from 'term:([A-Za-z0-9]+)');

WITH spend_terms AS (
  SELECT t."contractId", min(t."id") AS "termId", count(*) AS n
  FROM "contract_term" t
  WHERE t."termType" NOT IN (
      'price_reduction', 'market_share_price_reduction', 'capitated_price_reduction',
      'locked_pricing', 'volume_rebate', 'rebate_per_use', 'capitated_pricing_rebate',
      'po_rebate', 'payment_rebate', 'compliance_rebate', 'market_share', 'carve_out'
    )
    AND EXISTS (SELECT 1 FROM "contract_tier" x WHERE x."termId" = t."id")
  GROUP BY t."contractId"
)
UPDATE "rebate" r
SET "termId" = s."termId"
FROM spend_terms s
WHERE r."termId" IS NULL
  AND r."notes" LIKE '[auto-accrual]%'
  AND s."contractId" = r."contractId"
  AND s.n = 1;

WITH candidates AS (
  SELECT r."id" AS "rebateId", t."id" AS "termId"
  FROM "rebate" r
  JOIN "contract_term" t ON t."contractId" = r."contractId"
  JOIN "contract_tier" x ON x."termId" = t."id"
  WHERE r."termId" IS NULL
    AND r."notes" LIKE '[auto-accrual]%'
    AND r."notes" ~ '@\s*-?[0-9]+(\.[0-9]+)?\s*%'
    AND t."termType" NOT IN (
      'price_reduction', 'market_share_price_reduction', 'capitated_price_reduction',
      'locked_pricing', 'volume_rebate', 'rebate_per_use', 'capitated_pricing_rebate',
      'po_rebate', 'payment_rebate', 'compliance_rebate', 'market_share', 'carve_out'
    )
    AND x."rebateType" = 'percent_of_spend'
    AND x."rebateValue" * 100 = substring(r."notes" from '@\s*(-?[0-9]+(?:\.[0-9]+)?)\s*%')::numeric
  GROUP BY r."id", t."id"
),
unique_match AS (
  SELECT "rebateId", min("termId") AS "termId"
  FROM candidates
  GROUP BY "rebateId"
  HAVING count(*) = 1
)
UPDATE "rebate" r
SET "termId" = u."termId"
FROM unique_match u
WHERE r."id" = u."rebateId"
  AND r."termId" IS NULL;

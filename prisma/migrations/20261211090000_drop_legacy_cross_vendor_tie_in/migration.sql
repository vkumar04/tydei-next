LOCK TABLE "cross_vendor_tie_in", "cross_vendor_tie_in_member" IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  legacy RECORD;
  primary_id TEXT;
BEGIN
  FOR legacy IN SELECT * FROM "cross_vendor_tie_in" ORDER BY "createdAt", "id" LOOP
    IF legacy."status" <> 'active' THEN
      RAISE EXCEPTION 'cross_vendor_tie_in % has status %, which a tie-in bundle cannot store', legacy."id", legacy."status";
    END IF;

    SELECT c."id" INTO primary_id
    FROM "contract" c
    JOIN "cross_vendor_tie_in_member" m
      ON m."crossVendorTieInId" = legacy."id" AND m."vendorId" = c."vendorId"
    WHERE c."facilityId" = legacy."facilityId"
      AND c."contractType" = 'usage'
      AND c."status" IN ('active', 'expiring')
      AND c."effectiveDate" <= legacy."effectiveDate"
      AND c."expirationDate" >= legacy."expirationDate"
      AND NOT EXISTS (SELECT 1 FROM "contract_facility" cf WHERE cf."contractId" = c."id" AND cf."facilityId" <> legacy."facilityId")
      AND NOT EXISTS (SELECT 1 FROM "tie_in_bundle" b WHERE b."primaryContractId" = c."id")
    ORDER BY m."minimumSpend" DESC, c."createdAt", c."id"
    LIMIT 1;

    IF primary_id IS NULL THEN
      RAISE EXCEPTION 'cross_vendor_tie_in % has no contract that can be the primary of a tie-in bundle', legacy."id";
    END IF;

    INSERT INTO "tie_in_bundle" ("id", "primaryContractId", "complianceMode", "facilityBonusRate", "effectiveStart", "effectiveEnd", "createdAt", "updatedAt")
    VALUES (
      legacy."id",
      primary_id,
      'cross_vendor',
      CASE WHEN legacy."facilityBonusRequirement" = 'all_compliant' THEN legacy."facilityBonusRate" END,
      legacy."effectiveDate",
      legacy."expirationDate",
      legacy."createdAt",
      CURRENT_TIMESTAMP
    );

    INSERT INTO "tie_in_bundle_member" ("id", "bundleId", "vendorId", "weightPercent", "minimumSpend", "rebateContribution", "createdAt")
    SELECT m."id", legacy."id", m."vendorId", 0, m."minimumSpend", m."rebateContribution", m."createdAt"
    FROM "cross_vendor_tie_in_member" m
    WHERE m."crossVendorTieInId" = legacy."id";
  END LOOP;
END $$;

DROP TABLE "cross_vendor_tie_in_member";

DROP TABLE "cross_vendor_tie_in";

CREATE TEMP TABLE "_member_dropped" AS
SELECT "id", "organizationId", "role"
FROM (
  SELECT "id", "organizationId", "role", ROW_NUMBER() OVER (
    PARTITION BY "userId"
    ORDER BY "createdAt" ASC, "id" ASC
  ) AS rn
  FROM "member"
) ranked
WHERE ranked.rn > 1;

DELETE FROM "member" WHERE "id" IN (SELECT "id" FROM "_member_dropped");

UPDATE "member" m
SET "role" = CASE
    WHEN split_part(m."role", ':', 1) IN ('admin', 'owner') THEN m."role"
    ELSE 'admin' || COALESCE(substring(m."role" FROM ':.*$'), '')
  END,
  "accessTier" = 'super'
WHERE m."id" IN (
  SELECT DISTINCT ON (cand."organizationId") cand."id"
  FROM "member" cand
  JOIN "user" u ON u."id" = cand."userId"
  WHERE cand."organizationId" IN (SELECT d."organizationId" FROM "_member_dropped" d)
  AND NOT EXISTS (
    SELECT 1 FROM "member" mgr
    WHERE mgr."organizationId" = cand."organizationId"
      AND split_part(mgr."role", ':', 1) IN ('admin', 'owner')
      AND mgr."accessTier" = 'super'
  )
  ORDER BY
    cand."organizationId",
    (u."deactivatedAt" IS NOT NULL) ASC,
    (split_part(cand."role", ':', 1) IN ('admin', 'owner')) DESC,
    (cand."accessTier" = 'super') DESC,
    cand."createdAt" ASC,
    cand."id" ASC
);

DROP TABLE "_member_dropped";

DELETE FROM "facility_assignment" fa
WHERE NOT EXISTS (
  SELECT 1
  FROM "member" m
  JOIN "facility" home ON home."organizationId" = m."organizationId"
  JOIN "facility" target ON target."id" = fa."facilityId"
  WHERE m."userId" = fa."userId"
    AND (
      target."id" = home."id"
      OR (home."healthSystemId" IS NOT NULL AND target."healthSystemId" = home."healthSystemId")
    )
);

DELETE FROM "division_member" dm
WHERE NOT EXISTS (
  SELECT 1
  FROM "member" m
  JOIN "vendor" v ON v."organizationId" = m."organizationId"
  JOIN "vendor_division" d ON d."vendorId" = v."id"
  WHERE m."userId" = dm."userId"
    AND d."id" = dm."divisionId"
);

DROP INDEX IF EXISTS "member_userId_idx";

CREATE UNIQUE INDEX "member_userId_key" ON "member"("userId");

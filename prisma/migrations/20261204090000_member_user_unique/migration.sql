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
SET "role" = 'admin' || COALESCE(substring(m."role" FROM ':.*$'), '')
WHERE m."id" IN (
  SELECT DISTINCT ON (cand."organizationId") cand."id"
  FROM "member" cand
  JOIN "user" u ON u."id" = cand."userId"
  WHERE cand."organizationId" IN (
    SELECT d."organizationId" FROM "_member_dropped" d
    WHERE split_part(d."role", ':', 1) IN ('admin', 'owner')
  )
  AND NOT EXISTS (
    SELECT 1 FROM "member" adm
    WHERE adm."organizationId" = cand."organizationId"
      AND split_part(adm."role", ':', 1) IN ('admin', 'owner')
  )
  ORDER BY cand."organizationId", (u."deactivatedAt" IS NOT NULL) ASC, cand."createdAt" ASC, cand."id" ASC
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

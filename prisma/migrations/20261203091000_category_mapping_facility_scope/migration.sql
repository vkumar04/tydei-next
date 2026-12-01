ALTER TABLE "category_mapping" ADD COLUMN "facilityId" TEXT;

DELETE FROM "category_mapping"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT "id", ROW_NUMBER() OVER (
      PARTITION BY lower(btrim("cogCategory"))
      ORDER BY "isConfirmed" DESC, ("contractCategory" IS NULL) ASC, "createdAt" DESC, "id" DESC
    ) AS rn
    FROM "category_mapping"
    WHERE "facilityId" IS NULL
  ) ranked
  WHERE ranked.rn > 1
);

CREATE UNIQUE INDEX "category_mapping_facilityId_cogCategory_key" ON "category_mapping"("facilityId", "cogCategory") NULLS NOT DISTINCT;

ALTER TABLE "category_mapping" ADD CONSTRAINT "category_mapping_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "product_category" ADD COLUMN "facilityId" TEXT;

CREATE TEMP TABLE "_product_category_merge" AS
SELECT ranked."id" AS "dupId", ranked."keepId"
FROM (
  SELECT
    "id",
    FIRST_VALUE("id") OVER (
      PARTITION BY "facilityId", lower(btrim("name"))
      ORDER BY "createdAt" ASC, "id" ASC
    ) AS "keepId"
  FROM "product_category"
) ranked
WHERE ranked."id" <> ranked."keepId";

UPDATE "contract" c
SET "productCategoryId" = m."keepId"
FROM "_product_category_merge" m
WHERE c."productCategoryId" = m."dupId";

DELETE FROM "contract_product_category"
WHERE "id" IN (
  SELECT "id" FROM (
    SELECT
      cpc."id",
      ROW_NUMBER() OVER (
        PARTITION BY cpc."contractId", COALESCE(m."keepId", cpc."productCategoryId")
        ORDER BY (m."keepId" IS NULL) DESC, cpc."id" ASC
      ) AS rn
    FROM "contract_product_category" cpc
    LEFT JOIN "_product_category_merge" m ON m."dupId" = cpc."productCategoryId"
  ) ranked
  WHERE ranked.rn > 1
);

UPDATE "contract_product_category" cpc
SET "productCategoryId" = m."keepId"
FROM "_product_category_merge" m
WHERE cpc."productCategoryId" = m."dupId";

UPDATE "product_category" pc
SET "parentId" = m."keepId"
FROM "_product_category_merge" m
WHERE pc."parentId" = m."dupId";

UPDATE "product_category"
SET "parentId" = NULL
WHERE "parentId" = "id";

DELETE FROM "product_category"
WHERE "id" IN (SELECT "dupId" FROM "_product_category_merge");

DROP TABLE "_product_category_merge";

CREATE INDEX "product_category_facilityId_idx" ON "product_category"("facilityId");

CREATE UNIQUE INDEX "product_category_facilityId_name_key" ON "product_category"("facilityId", lower(btrim("name"))) NULLS NOT DISTINCT;

ALTER TABLE "product_category" ADD CONSTRAINT "product_category_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "category_mapping" ADD COLUMN "facilityId" TEXT;

CREATE UNIQUE INDEX "category_mapping_facilityId_cogCategory_key" ON "category_mapping"("facilityId", "cogCategory") NULLS NOT DISTINCT;

ALTER TABLE "category_mapping" ADD CONSTRAINT "category_mapping_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

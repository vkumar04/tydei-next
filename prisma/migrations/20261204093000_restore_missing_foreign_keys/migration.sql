DO $$
DECLARE
  orphan_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'contract_capital_line_item_contractId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    LOCK TABLE "contract", "contract_capital_line_item" IN SHARE ROW EXCLUSIVE MODE;

    DELETE FROM "contract_capital_line_item" li
    WHERE NOT EXISTS (
      SELECT 1 FROM "contract" c WHERE c."id" = li."contractId"
    );
    GET DIAGNOSTICS orphan_count = ROW_COUNT;
    RAISE NOTICE 'restore_missing_foreign_keys: deleted % orphaned contract_capital_line_item row(s)', orphan_count;

    ALTER TABLE "contract_capital_line_item" ADD CONSTRAINT "contract_capital_line_item_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'cross_vendor_tie_in_facilityId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "cross_vendor_tie_in" ADD CONSTRAINT "cross_vendor_tie_in_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'cross_vendor_tie_in_member_crossVendorTieInId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "cross_vendor_tie_in_member" ADD CONSTRAINT "cross_vendor_tie_in_member_crossVendorTieInId_fkey" FOREIGN KEY ("crossVendorTieInId") REFERENCES "cross_vendor_tie_in"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'cross_vendor_tie_in_member_vendorId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "cross_vendor_tie_in_member" ADD CONSTRAINT "cross_vendor_tie_in_member_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'CasePayorLinkSource'
      AND n.nspname = current_schema()
  ) THEN
    CREATE TYPE "CasePayorLinkSource" AS ENUM ('import', 'manual', 'backfill');
  END IF;
END $$;

ALTER TABLE "case_record" ADD COLUMN IF NOT EXISTS "payorContractId" TEXT;

ALTER TABLE "case_record" ADD COLUMN IF NOT EXISTS "payorLinkSource" "CasePayorLinkSource";

CREATE INDEX IF NOT EXISTS "case_record_facilityId_payorContractId_idx" ON "case_record"("facilityId", "payorContractId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'case_record_payorContractId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "case_record" ADD CONSTRAINT "case_record_payorContractId_fkey" FOREIGN KEY ("payorContractId") REFERENCES "payor_contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

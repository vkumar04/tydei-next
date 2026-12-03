DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'POType'
      AND n.nspname = current_schema()
  ) THEN
    CREATE TYPE "POType" AS ENUM ('standard', 'blanket', 'planned', 'contract', 'emergency');
  END IF;
END $$;

ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "poType" "POType";

CREATE INDEX IF NOT EXISTS "po_line_item_contractId_idx" ON "po_line_item"("contractId");

DO $$
DECLARE
  orphan_count integer;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'po_line_item_contractId_fkey'
      AND n.nspname = current_schema()
  ) THEN
    LOCK TABLE "contract", "po_line_item" IN SHARE ROW EXCLUSIVE MODE;

    UPDATE "po_line_item" li
    SET "contractId" = NULL
    WHERE li."contractId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM "contract" c WHERE c."id" = li."contractId"
      );
    GET DIAGNOSTICS orphan_count = ROW_COUNT;
    RAISE NOTICE 'po_type_and_line_contract_link: cleared % dangling po_line_item contract link(s)', orphan_count;

    ALTER TABLE "po_line_item" ADD CONSTRAINT "po_line_item_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'POFulfillmentStatus'
      AND n.nspname = current_schema()
  ) THEN
    CREATE TYPE "POFulfillmentStatus" AS ENUM ('partial', 'fulfilled');
  END IF;
END $$;

ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "acknowledgedAt" TIMESTAMP(3);
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "acknowledgedById" TEXT;
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "fulfilledAt" TIMESTAMP(3);
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "fulfilledById" TEXT;
ALTER TABLE "purchase_order" ADD COLUMN IF NOT EXISTS "fulfillmentStatus" "POFulfillmentStatus";
ALTER TABLE "po_line_item" ADD COLUMN IF NOT EXISTS "quantityFulfilled" INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'purchase_order_acknowledgedById_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_acknowledgedById_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE c.conname = 'purchase_order_fulfilledById_fkey'
      AND n.nspname = current_schema()
  ) THEN
    ALTER TABLE "purchase_order" ADD CONSTRAINT "purchase_order_fulfilledById_fkey" FOREIGN KEY ("fulfilledById") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

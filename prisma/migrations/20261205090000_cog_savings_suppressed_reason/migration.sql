ALTER TABLE "cog_record" ADD COLUMN IF NOT EXISTS "savingsSuppressedReason" TEXT;

ALTER TABLE "vendor_cog_record" ADD COLUMN IF NOT EXISTS "savingsSuppressedReason" TEXT;

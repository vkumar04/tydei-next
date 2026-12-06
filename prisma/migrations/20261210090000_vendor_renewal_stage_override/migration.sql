-- CreateEnum
CREATE TYPE "VendorRenewalManualStage" AS ENUM ('due_180', 'due_90', 'beyond_180');

-- CreateTable
CREATE TABLE "vendor_renewal_stage_override" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "stage" "VendorRenewalManualStage" NOT NULL,
    "setForExpiration" DATE NOT NULL,
    "setAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "setByUserId" TEXT NOT NULL,

    CONSTRAINT "vendor_renewal_stage_override_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendor_renewal_stage_override_contractId_key" ON "vendor_renewal_stage_override"("contractId");

-- CreateIndex
CREATE INDEX "vendor_renewal_stage_override_vendorId_idx" ON "vendor_renewal_stage_override"("vendorId");

-- AddForeignKey
ALTER TABLE "vendor_renewal_stage_override" ADD CONSTRAINT "vendor_renewal_stage_override_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_renewal_stage_override" ADD CONSTRAINT "vendor_renewal_stage_override_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

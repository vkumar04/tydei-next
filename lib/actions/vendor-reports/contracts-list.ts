"use server"

import { prisma } from "@/lib/db"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { serialize } from "@/lib/serialize"
import { contractsOwnedByVendor } from "@/lib/actions/contracts-vendor-auth"
import type { VendorReportsContract } from "@/components/vendor/reports/hub/vendor-reports-types"
import { engineEligibleContractWhere } from "@/lib/contracts/lifecycle-status"

export async function getVendorReportContracts(): Promise<
  VendorReportsContract[]
> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contracts = await prisma.contract.findMany({
    where: {
      ...contractsOwnedByVendor(vendor.id, divisionIds),
      ...engineEligibleContractWhere(),
    },
    include: {
      vendor: { select: { id: true, name: true } },
      facility: { select: { id: true, name: true } },
    },
    orderBy: { name: "asc" },
  })

  return serialize(
    contracts.map((c) => ({
      id: c.id,
      name: c.name,
      contractType: c.contractType,
      status: c.status,
      vendorId: c.vendor.id,
      vendorName: c.vendor.name,
      facilityId: c.facility?.id ?? null,
      facilityName: c.facility?.name ?? "—",
      isPrimary: c.vendor.id === vendor.id,
    })),
  )
}

import type { PrismaClient } from "@/lib/generated/prisma/client"
import type { Facilities } from "./health-systems"
import type { Vendors } from "./vendors"

const now = new Date()
const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())
const oneYearFromNow = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())

export async function seedCrossVendorTieIns(
  prisma: PrismaClient,
  deps: { facilities: Facilities; vendors: Vendors },
) {
  const { facilities, vendors } = deps
  let count = 0

  const tieIn = await prisma.crossVendorTieIn.create({
    data: {
      facilityId: facilities.lighthouseSurgical.id,
      name: "Lighthouse Ortho Bundle 2026",
      facilityBonusRate: 1.0,
      facilityBonusRequirement: "all_compliant",
      status: "active",
      effectiveDate: oneYearAgo,
      expirationDate: oneYearFromNow,
      members: {
        create: [
          {
            vendorId: vendors.stryker.id,
            minimumSpend: 1_500_000,
            rebateContribution: 2.5,
          },
          {
            vendorId: vendors.smithNephew.id,
            minimumSpend: 600_000,
            rebateContribution: 2.0,
          },
          {
            vendorId: vendors.arthrex.id,
            minimumSpend: 400_000,
            rebateContribution: 2.0,
          },
        ],
      },
    },
  })
  count++
  console.log(`  Cross-vendor tie-ins: ${count} (${tieIn.name})`)
  return count
}

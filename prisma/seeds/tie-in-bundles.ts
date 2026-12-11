import type { PrismaClient } from "@/lib/generated/prisma/client"
import type { Vendors } from "./vendors"
import type { Contracts } from "./contracts"

const now = new Date()
const oneYearAgo = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate())
const oneYearFromNow = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate())

export const LIGHTHOUSE_ORTHO_BUNDLE_MEMBERS = [
  { vendorKey: "stryker", minimumSpend: 1_500_000, rebateContribution: 2.5 },
  { vendorKey: "smithNephew", minimumSpend: 600_000, rebateContribution: 2.0 },
  { vendorKey: "arthrex", minimumSpend: 400_000, rebateContribution: 2.0 },
] as const

export const LIGHTHOUSE_ORTHO_BUNDLE_FACILITY_BONUS_RATE = 1.0

export async function seedTieInBundles(
  prisma: PrismaClient,
  deps: { vendors: Vendors; contracts: Contracts },
) {
  const { vendors, contracts } = deps

  const bundle = await prisma.tieInBundle.create({
    data: {
      primaryContractId: contracts.snSports.id,
      complianceMode: "cross_vendor",
      facilityBonusRate: LIGHTHOUSE_ORTHO_BUNDLE_FACILITY_BONUS_RATE,
      effectiveStart: oneYearAgo,
      effectiveEnd: oneYearFromNow,
      members: {
        create: LIGHTHOUSE_ORTHO_BUNDLE_MEMBERS.map((m) => ({
          vendorId: vendors[m.vendorKey].id,
          weightPercent: 0,
          minimumSpend: m.minimumSpend,
          rebateContribution: m.rebateContribution,
        })),
      },
    },
  })
  console.log(`  Tie-in bundles: 1 (cross_vendor, ${bundle.id})`)
  return 1
}

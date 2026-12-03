import { Prisma } from "@/lib/generated/prisma/client"
import { optionalPrimaryContractVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { excludeVendorProposalAlerts } from "@/lib/alerts/vendor-proposal-filter"

export function vendorAlertDivisionWhere(
  divisionIds: string[] | undefined,
): Prisma.AlertWhereInput {
  if (divisionIds === undefined) return {}
  return {
    OR: [
      { metadata: { path: ["vendor_division_id"], equals: Prisma.AnyNull } },
      ...divisionIds.map((id) => ({
        metadata: { path: ["vendor_division_id"], equals: id },
      })),
    ],
  }
}

export function vendorAlertScope(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.AlertWhereInput[] {
  return [
    { vendorId },
    optionalPrimaryContractVisibleWhere(vendorId, divisionIds),
    vendorAlertDivisionWhere(divisionIds),
    { portalType: "vendor" },
    excludeVendorProposalAlerts(),
  ]
}

import type { Prisma } from "@/lib/generated/prisma/client"
import { optionalPrimaryContractVisibleWhere } from "@/lib/actions/contracts-vendor-auth"
import { excludeVendorProposalAlerts } from "@/lib/alerts/vendor-proposal-filter"

export function vendorAlertScope(
  vendorId: string,
  divisionIds: string[] | undefined,
): Prisma.AlertWhereInput[] {
  return [
    { vendorId },
    optionalPrimaryContractVisibleWhere(vendorId, divisionIds),
    { portalType: "vendor" },
    excludeVendorProposalAlerts(),
  ]
}

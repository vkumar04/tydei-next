import type { Prisma } from "@/lib/generated/prisma/client"

export interface ReportVendorFilterScope {
  contractIds: string[]
  cogWhere: Prisma.COGRecordWhereInput
}

export function reportVendorFilterScope(
  selectedVendorId: string,
  primaryContracts: readonly { id: string }[],
): ReportVendorFilterScope {
  const contractIds = primaryContracts.map((c) => c.id)
  return {
    contractIds,
    cogWhere: {
      OR: [{ vendorId: selectedVendorId }, { contractId: { in: contractIds } }],
    },
  }
}

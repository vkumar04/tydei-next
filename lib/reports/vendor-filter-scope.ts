import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"

export interface ReportVendorFilterScope {
  contractIds: string[]
  vendorIds: string[]
}

export function reportVendorFilterScope(
  selectedVendorId: string,
  primaryContracts: readonly {
    id: string
    vendorId: string | null
    additionalVendorIds?: string[] | null
  }[],
): ReportVendorFilterScope {
  const vendorIds = new Set<string>([selectedVendorId])
  for (const c of primaryContracts) {
    for (const v of contractVendorIds(c)) vendorIds.add(v)
  }
  return {
    contractIds: primaryContracts.map((c) => c.id),
    vendorIds: [...vendorIds],
  }
}

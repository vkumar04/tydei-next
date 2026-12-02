import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { thresholdTermCategoryNames } from "@/lib/contracts/cog-category-filter"
import { computeWindowMarketShare } from "@/lib/contracts/recompute/threshold"

export async function loadOpenWindowMarketShare(input: {
  contract: {
    vendorId: string | null
    additionalVendorIds?: string[] | null
    productCategory: { name: string } | null
  }
  term: Parameters<typeof thresholdTermCategoryNames>[0]
  facilityIds: readonly string[]
  periodStart: string | null
  periodEnd: string | null
  asOf: Date
}): Promise<number | null> {
  if (!input.periodStart || !input.periodEnd) return null
  const vendorIds = contractVendorIds(input.contract)
  if (vendorIds.length === 0) return null
  return computeWindowMarketShare({
    facilityId: input.facilityIds,
    vendorIds,
    scopedCategoryNames: thresholdTermCategoryNames(
      input.term,
      input.contract.productCategory?.name ?? null,
    ),
    periodStart: new Date(input.periodStart),
    periodEnd: new Date(Math.min(new Date(input.periodEnd).getTime(), input.asOf.getTime())),
  })
}

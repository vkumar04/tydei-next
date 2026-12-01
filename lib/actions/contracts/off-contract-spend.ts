"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { serialize } from "@/lib/serialize"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export interface OffContractSpendItem {
  vendorItemNo: string
  totalSpend: number
}

export interface OffContractSpendResult {
  /**
   * Spend on SKUs that matched the contract's pricing file.
   * matchStatus IN (on_contract, price_variance).
   */
  onContract: number
  /**
   * Spend on this contract's vendor where the SKU was NOT in the pricing file.
   * matchStatus === off_contract_item. This is a pricing gap, NOT leakage.
   */
  notPriced: number
  /**
   * Same-vendor COG rows the matcher has not yet classified.
   * matchStatus === out_of_scope. NOT leakage — these SKUs are on this
   * contract's vendor but the match pipeline hasn't placed them yet
   * (e.g. pending match re-run, or the SKU is outside every contract's
   * priced list on the same vendor). Surfacing this bucket separately
   * stops it from inflating the "Off Contract" number.
   */
  preMatch: number
  /**
   * Spend truly outside any contract — different vendor or unknown vendor.
   * matchStatus === unknown_vendor.
   */
  offContract: number
  /** Top on-contract / price-variance items by spend. */
  topOnContract: OffContractSpendItem[]
  /** Top "Not Priced" items (vendor is on-contract, SKU isn't priced). */
  topNotPriced: OffContractSpendItem[]
  /** Top pre-match items (same-vendor out_of_scope). */
  topPreMatch: OffContractSpendItem[]
  /** Top truly off-contract items (unknown_vendor). */
  topOffContract: OffContractSpendItem[]
  /**
   * On-contract spend in the trailing 12 months — sublabel context next to
   * the LIFETIME headline. NOTE: this is this card's own bucket (matched
   * statuses over scopeOR) clamped to 12 months — it is NOT the header's
   * "Current Spend (Last 12 Months)", which runs a 3-tier cascade
   * (ContractPeriod → contract-stamped COG → vendor-wide) with no
   * matchStatus filter. The two can legitimately differ; do not present
   * them as the same number (review F6).
   */
  onContractLast12mo: number

  // --- Back-compat shims for legacy callers ---
  /** @deprecated alias for topOffContract. Kept for backward compatibility. */
  offContractItems: OffContractSpendItem[]
}

export async function getOffContractSpend(
  contractId: string,
): Promise<OffContractSpendResult> {
  const { facility } = await requireFacility()
  const contract = await prisma.contract.findUniqueOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
    },
  })
  const facilityWhere = cogFacilityWhere(contractAccrualFacilityIds(contract, facility.id))

  // Bug 11/12 (Vick 2026-06-02): group contracts carry additional vendors
  // (additionalVendorIds). The prior scope only counted contract.vendorId,
  // so a grouped contract's "On Contract" total dropped every other vendor's
  // spend — the user saw 500K when the real grouped spend was many times
  // that. Use the canonical contractVendorIds() so un-enriched same-group
  // rows count for ALL the contract's vendors, not just the primary.
  const vendorIds = contractVendorIds(contract)

  // Scope to rows enriched for this contract, plus un-enriched rows for any
  // of the contract's (grouped) vendors (so pre-enrichment data still
  // counts). This prevents spend from a sibling contract on the same vendor
  // from leaking in.
  const scopeOR = [
    { contractId: contract.id },
    { contractId: null, vendorId: { in: vendorIds } },
  ]

  // 2026-06-10 (Charles "the on off contract should be showing all spend on
  // this contract for all time not just the last 12 months"): the headline
  // buckets are LIFETIME — no date clamp. The 2026-06-09 trailing-12mo clamp
  // (added so the card reconciled with the header) now lives only in the
  // `onContractLast12mo` sublabel, so both windows stay visible without the
  // main number silently shrinking to the header's window.
  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()
  const trailing12moWindow = {
    transactionDate: { gte: windowStart, lte: windowEnd },
  }

  const [
    onAgg,
    on12moAgg,
    notPricedAgg,
    preMatchAgg,
    offAgg,
    onItems,
    notPricedItems,
    preMatchItems,
    offItems,
  ] = await Promise.all([
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        ...trailing12moWindow,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "off_contract_item",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "out_of_scope",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "unknown_vendor",
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: { in: ["on_contract", "price_variance"] },
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "off_contract_item",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "out_of_scope",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
    prisma.cOGRecord.groupBy({
      by: ["vendorItemNo"],
      where: {
        ...facilityWhere,
        OR: scopeOR,
        matchStatus: "unknown_vendor",
        vendorItemNo: { not: null },
      },
      _sum: { extendedPrice: true },
      orderBy: { _sum: { extendedPrice: "desc" } },
      take: 10,
    }),
  ])

  const toItems = (
    rows: Array<{
      vendorItemNo: string | null
      _sum: { extendedPrice: unknown } | null
    }>,
  ): OffContractSpendItem[] =>
    rows
      .filter(
        (r): r is typeof r & { vendorItemNo: string } =>
          r.vendorItemNo !== null,
      )
      .map((r) => ({
        vendorItemNo: r.vendorItemNo,
        totalSpend: Number(r._sum?.extendedPrice ?? 0),
      }))

  const topOnContract = toItems(onItems)
  const topNotPriced = toItems(notPricedItems)
  const topPreMatch = toItems(preMatchItems)
  const topOffContract = toItems(offItems)

  return serialize({
    onContract: Number(onAgg._sum?.extendedPrice ?? 0),
    onContractLast12mo: Number(on12moAgg._sum?.extendedPrice ?? 0),
    notPriced: Number(notPricedAgg._sum?.extendedPrice ?? 0),
    preMatch: Number(preMatchAgg._sum?.extendedPrice ?? 0),
    offContract: Number(offAgg._sum?.extendedPrice ?? 0),
    topOnContract,
    topNotPriced,
    topPreMatch,
    topOffContract,
    // Legacy alias so older callers (and any stale cached queries) keep working.
    offContractItems: topOffContract,
  })
}

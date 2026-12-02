"use server"

import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { calculateCarveOut } from "@/lib/rebates/engine/carve-out"
import { buildCarveOutLines } from "@/lib/contracts/carve-out-lines"
import { carveOutBasisWhere } from "@/lib/contracts/accrual-spend-filter"
import { zeroResult } from "@/lib/rebates/engine/types"
import type {
  CarveOutConfig,
  PeriodData,
  PurchaseRecord,
  RebateResult,
} from "@/lib/rebates/engine/types"
import { canonicalizeCategoryName } from "@/lib/contracts/category-canonical"
import { serialize } from "@/lib/serialize"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

interface CarveOutTermLike {
  termType: string
  termName: string
  appliesTo: string | null
  categories: string[]
  tiers: Array<{ rebateValue: unknown; rebateType: string }>
}

export async function getCarveOutRebate(
  contractId: string,
): Promise<RebateResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirstOrThrow({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      terms: { select: CARVE_OUT_TERM_SELECT },
    },
  })
  return _buildCarveOutRebate(
    contract,
    contractAccrualFacilityIds(contract, facility.id),
  )
}

const CARVE_OUT_TERM_SELECT = {
  termType: true,
  termName: true,
  appliesTo: true,
  categories: true,
  tiers: {
    select: { rebateValue: true, rebateType: true },
    orderBy: { tierNumber: "desc" as const },
    take: 1,
  },
} as const

export async function getVendorCarveOutRebate(
  contractId: string,
): Promise<RebateResult> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contract = await prisma.contract.findFirstOrThrow({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      terms: { select: CARVE_OUT_TERM_SELECT },
    },
  })
  return _buildCarveOutRebate(contract, contractParticipatingFacilityIds(contract))
}

async function _buildCarveOutRebate(
  contract: {
    id: string
    vendorId: string | null
    additionalVendorIds: string[]
    terms: CarveOutTermLike[]
  },
  facilityIds: readonly string[],
): Promise<RebateResult> {
  const hasCarveOutTerm = contract.terms.some(
    (t) => t.termType === "carve_out",
  )
  if (!hasCarveOutTerm) {
    const empty = calculateCarveOut(
      { type: "CARVE_OUT", lines: [] },
      { purchases: [], totalSpend: 0, periodLabel: "no carve-out term" },
    )
    return serialize(empty)
  }
  if (facilityIds.length === 0) {
    const empty = calculateCarveOut(
      { type: "CARVE_OUT", lines: [] },
      { purchases: [], totalSpend: 0, periodLabel: "no facility" },
    )
    return serialize(empty)
  }

  const vendorIds = contractVendorIds(contract)

  const [pricingItems, cogRecords] = await Promise.all([
    prisma.contractPricing.findMany({
      where: {
        contractId: contract.id,
        carveOutPercent: { not: null },
      },
      select: {
        id: true,
        vendorItemNo: true,
        carveOutPercent: true,
        createdAt: true,
      },
    }),
    prisma.cOGRecord.findMany({
      where: {
        ...cogFacilityWhere(facilityIds),
        ...carveOutBasisWhere(contract.id, vendorIds),
      },
      select: {
        vendorItemNo: true,
        quantity: true,
        unitCost: true,
        extendedPrice: true,
        transactionDate: true,
        category: true,
      },
    }),
  ])

  const lines = buildCarveOutLines(pricingItems)

  if (lines.length === 0) {
    const carveOutTerm = contract.terms.find((t) => t.termType === "carve_out")
    const topTier = carveOutTerm?.tiers?.[0]
    if (carveOutTerm && topTier && topTier.rebateType === "percent_of_spend") {
      const fraction = Number(topTier.rebateValue)
      const scopedCategories =
        carveOutTerm.appliesTo === "specific_category"
          ? carveOutTerm.categories.map(canonicalizeCategoryName)
          : null
      const inScope = (cat: string | null) =>
        scopedCategories === null ||
        scopedCategories.includes(canonicalizeCategoryName(cat ?? ""))
      const spend = cogRecords
        .filter((r) => inScope(r.category))
        .reduce((s, r) => s + Number(r.extendedPrice ?? 0), 0)
      if (fraction > 0 && spend > 0) {
        const rebateEarned = spend * fraction
        const result = zeroResult("CARVE_OUT", null)
        result.rebateEarned = rebateEarned
        result.eligibleSpend = spend
        result.carveOutLines = [
          {
            referenceNumber: carveOutTerm.termName || "Carve-out (spend rebate)",
            rateType: "PERCENT_OF_SPEND",
            totalSpend: spend,
            totalUnits: 0,
            lineRebate: rebateEarned,
          },
        ]
        return serialize(result)
      }
    }
    const empty = calculateCarveOut(
      { type: "CARVE_OUT", lines: [] },
      { purchases: [], totalSpend: 0, periodLabel: "no carve-out lines" },
    )
    return serialize(empty)
  }

  const purchases: PurchaseRecord[] = cogRecords
    .filter(
      (r): r is typeof r & { vendorItemNo: string } =>
        r.vendorItemNo !== null,
    )
    .map((r) => ({
      referenceNumber: r.vendorItemNo,
      productCategory: r.category,
      quantity: r.quantity,
      unitPrice: Number(r.unitCost),
      extendedPrice: Number(r.extendedPrice ?? 0),
      purchaseDate: r.transactionDate,
    }))

  const totalSpend = purchases.reduce((s, p) => s + p.extendedPrice, 0)
  const periodData: PeriodData = {
    purchases,
    totalSpend,
    periodLabel: null,
  }

  const config: CarveOutConfig = { type: "CARVE_OUT", lines }
  const result = calculateCarveOut(config, periodData)
  return serialize(result)
}

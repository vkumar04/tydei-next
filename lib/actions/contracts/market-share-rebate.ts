"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { calculateRebate } from "@/lib/rebates/engine"
import { buildRebateConfigFromPrisma } from "@/lib/rebates/prisma-engine-bridge"
import type {
  PeriodData,
  PurchaseRecord,
  RebateResult,
} from "@/lib/rebates/engine/types"
import { serialize } from "@/lib/serialize"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export interface MarketShareRebateInput {
  contractId: string
  periodStart?: Date | null
  periodEnd?: Date | null
}

export interface MarketShareRebateContractResult {
  contractId: string
  termId: string | null
  result: RebateResult | null
  diagnostics: {
    skipReason?: string
    category?: string | null
    vendorCategorySpend?: number
    totalCategorySpend?: number
  }
}

export async function getMarketShareRebateForContract(
  input: MarketShareRebateInput,
): Promise<MarketShareRebateContractResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findUnique({
    where: contractOwnershipWhere(input.contractId, facility.id),
    include: {
      terms: {
        where: {
          termType: { in: ["market_share", "market_share_price_reduction"] },
        },
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
    },
  })

  if (!contract) {
    return serialize({
      contractId: input.contractId,
      termId: null,
      result: null,
      diagnostics: { skipReason: "contract not visible to facility" },
    })
  }

  const term = contract.terms[0]
  if (!term) {
    return serialize({
      contractId: input.contractId,
      termId: null,
      result: null,
      diagnostics: { skipReason: "no market_share term on contract" },
    })
  }

  const config = buildRebateConfigFromPrisma(term)
  if (
    !config ||
    (config.type !== "MARKET_SHARE_REBATE" &&
      config.type !== "MARKET_SHARE_PRICE_REDUCTION")
  ) {
    return serialize({
      contractId: input.contractId,
      termId: term.id,
      result: null,
      diagnostics: {
        skipReason: `bridge returned ${config?.type ?? "null"} for market_share term`,
      },
    })
  }

  const category: string | null =
    config.type === "MARKET_SHARE_REBATE" && config.marketShareCategory
      ? config.marketShareCategory
      : contract.productCategory?.name ?? null

  const start = input.periodStart ?? contract.effectiveDate
  const end = new Date(
    Math.min(
      (input.periodEnd ?? new Date()).getTime(),
      contract.expirationDate.getTime(),
    ),
  )

  const cog = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(contractAccrualFacilityIds(contract, facility.id)),
      transactionDate: { gte: start, lte: end },
      ...(category ? { category } : {}),
    },
    select: {
      vendorId: true,
      inventoryNumber: true,
      category: true,
      quantity: true,
      unitCost: true,
      extendedPrice: true,
      transactionDate: true,
    },
  })

  const totalCategorySpend = cog.reduce(
    (acc, r) => acc + Number(r.extendedPrice ?? 0),
    0,
  )
  const vendorRows = cog.filter((r) => r.vendorId === contract.vendorId)
  const vendorCategorySpend = vendorRows.reduce(
    (acc, r) => acc + Number(r.extendedPrice ?? 0),
    0,
  )

  const purchases: PurchaseRecord[] = vendorRows.map((r) => ({
    referenceNumber: r.inventoryNumber,
    productCategory: r.category ?? null,
    quantity: Number(r.quantity ?? 0),
    unitPrice: Number(r.unitCost ?? 0),
    extendedPrice: Number(r.extendedPrice ?? 0),
    purchaseDate: r.transactionDate,
  }))

  const periodData: PeriodData = {
    purchases,
    totalSpend: vendorCategorySpend,
    totalCategorySpend,
    vendorCategorySpend,
    periodLabel: `${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`,
  }

  const result = calculateRebate(config, periodData)

  return serialize({
    contractId: input.contractId,
    termId: term.id,
    result,
    diagnostics: {
      category,
      vendorCategorySpend,
      totalCategorySpend,
    },
  })
}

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

export interface CapitatedRebateInput {
  contractId: string
  periodStart?: Date | null
  periodEnd?: Date | null
}

export interface CapitatedRebateResult {
  contractId: string
  termId: string | null
  result: RebateResult | null
  diagnostics: {
    skipReason?: string
    periodCap?: number
    groupedReferenceNumberCount?: number
  }
}

export async function getCapitatedRebateForContract(
  input: CapitatedRebateInput,
): Promise<CapitatedRebateResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findUnique({
    where: contractOwnershipWhere(input.contractId, facility.id),
    include: {
      terms: {
        where: { termType: "capitated_price_reduction" },
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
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
      diagnostics: {
        skipReason: "no capitated_price_reduction term on contract",
      },
    })
  }

  const config = buildRebateConfigFromPrisma(term)
  if (!config || config.type !== "CAPITATED") {
    return serialize({
      contractId: input.contractId,
      termId: term.id,
      result: null,
      diagnostics: {
        skipReason: `bridge returned ${config?.type ?? "null"} for capitated_price_reduction term (likely missing periodCap)`,
      },
    })
  }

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
      vendorId: contract.vendorId,
      transactionDate: { gte: start, lte: end },
    },
    select: {
      inventoryNumber: true,
      category: true,
      quantity: true,
      unitCost: true,
      extendedPrice: true,
      transactionDate: true,
    },
  })

  const purchases: PurchaseRecord[] = cog.map((r) => ({
    referenceNumber: r.inventoryNumber,
    productCategory: r.category ?? null,
    quantity: Number(r.quantity ?? 0),
    unitPrice: Number(r.unitCost ?? 0),
    extendedPrice: Number(r.extendedPrice ?? 0),
    purchaseDate: r.transactionDate,
  }))
  const totalSpend = purchases.reduce((acc, p) => acc + p.extendedPrice, 0)

  const periodData: PeriodData = {
    purchases,
    totalSpend,
    periodLabel: `${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`,
  }

  const result = calculateRebate(config, periodData)

  return serialize({
    contractId: input.contractId,
    termId: term.id,
    result,
    diagnostics: {
      periodCap: config.periodCap,
      groupedReferenceNumberCount: config.groupedReferenceNumbers.length,
    },
  })
}

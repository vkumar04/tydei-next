"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractOwnershipWhere } from "@/lib/actions/contracts-auth"
import { calculateTieInCapital } from "@/lib/rebates/engine/tie-in-capital"
import { buildRebateConfigFromPrisma } from "@/lib/rebates/prisma-engine-bridge"
import {
  normalizeCapitalLineItems,
  sumCapitalCost,
  sumInitialSales,
  type NormalizedCapitalLineItem,
} from "@/lib/contracts/capital-line-items"
import type {
  AmortizationEntry,
  PeriodData,
  PurchaseRecord,
  RebateResult,
  TieInCapitalConfig,
} from "@/lib/rebates/engine/types"
import { serialize } from "@/lib/serialize"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
} from "@/lib/contracts/contract-facility-scope"

export interface TieInCapitalPeriodInput {
  contractId: string
  periodNumber?: number
  carriedForwardShortfall?: number
  periodStart?: Date | null
  periodEnd?: Date | null
}

export interface TieInCapitalPerLineResult {
  lineItemId: string
  lineDescription: string
  engineResult: RebateResult
}

export interface TieInCapitalPeriodResult {
  contractId: string
  result: RebateResult | null
  perLine: TieInCapitalPerLineResult[]
  totalScheduledAmortizationDue: number
  totalRebateApplied: number
  totalShortfall: number
  totalRemainingBalance: number
  warnings: string[]
  diagnostics: {
    skipReason?: string
  }
}

function emptyResult(
  contractId: string,
  skipReason: string,
): TieInCapitalPeriodResult {
  return {
    contractId,
    result: null,
    perLine: [],
    totalScheduledAmortizationDue: 0,
    totalRebateApplied: 0,
    totalShortfall: 0,
    totalRemainingBalance: 0,
    warnings: [],
    diagnostics: { skipReason },
  }
}

export async function getTieInCapitalForContractPeriod(
  input: TieInCapitalPeriodInput,
): Promise<TieInCapitalPeriodResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findUnique({
    where: contractOwnershipWhere(input.contractId, facility.id),
    include: {
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      amortizationRows: { orderBy: { periodNumber: "asc" } },
      contractFacilities: { select: { facilityId: true } },
    },
  })

  if (!contract) {
    return serialize(
      emptyResult(input.contractId, "contract not visible to facility"),
    )
  }

  if (
    contract.contractType !== "tie_in" &&
    contract.contractType !== "capital"
  ) {
    return serialize(
      emptyResult(input.contractId, "contract is not tie_in / capital"),
    )
  }

  const lineItems = normalizeCapitalLineItems(contract)
  if (lineItems.length === 0) {
    return serialize(
      emptyResult(input.contractId, "no ContractCapitalLineItem rows"),
    )
  }

  const candidateTerm = contract.terms.find((t) => {
    const cfg = buildRebateConfigFromPrisma(t)
    return cfg?.type === "SPEND_REBATE"
  })
  if (!candidateTerm) {
    return serialize(
      emptyResult(
        input.contractId,
        "no SPEND_REBATE-shaped term to embed as the nested engine",
      ),
    )
  }
  const nestedConfig = buildRebateConfigFromPrisma(candidateTerm)
  if (!nestedConfig || nestedConfig.type !== "SPEND_REBATE") {
    return serialize(
      emptyResult(
        input.contractId,
        "bridge produced non-SPEND_REBATE config",
      ),
    )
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

  const periodLabel = `${start.toISOString().slice(0, 10)}..${end.toISOString().slice(0, 10)}`
  const periodData: PeriodData = {
    purchases,
    totalSpend,
    periodLabel,
  }

  const periodNumber = input.periodNumber ?? 1
  const carriedForwardShortfall = input.carriedForwardShortfall ?? 0

  const storedSchedule: AmortizationEntry[] =
    contract.amortizationShape === "custom"
      ? contract.amortizationRows.map((r) => ({
          periodNumber: r.periodNumber,
          openingBalance: Number(r.openingBalance),
          interestCharge: Number(r.interestCharge),
          principalDue: Number(r.principalDue),
          amortizationDue: Number(r.amortizationDue),
          closingBalance: Number(r.closingBalance),
        }))
      : []
  const evaluatedItems: NormalizedCapitalLineItem[] =
    storedSchedule.length > 0
      ? [
          {
            ...lineItems[0]!,
            description:
              lineItems.length === 1 ? lineItems[0]!.description : "Capital schedule",
            contractTotal: sumCapitalCost(lineItems),
            initialSales: sumInitialSales(lineItems),
          },
        ]
      : lineItems

  const perLine: TieInCapitalPerLineResult[] = evaluatedItems.map((item) =>
    evaluateLine({
      item,
      nestedConfig,
      periodData,
      periodNumber,
      carriedForwardShortfall,
      storedSchedule,
    }),
  )

  const totalScheduledAmortizationDue = perLine.reduce(
    (acc, l) => acc + (l.engineResult.amortizationEntry?.amortizationDue ?? 0),
    0,
  )
  const totalRebateApplied = perLine.reduce(
    (acc, l) => acc + l.engineResult.rebateEarned,
    0,
  )
  const totalShortfall = perLine.reduce(
    (acc, l) =>
      acc +
      (l.engineResult.trueUpAdjustment > 0
        ? l.engineResult.trueUpAdjustment
        : 0),
    0,
  )
  const totalRemainingBalance = perLine.reduce(
    (acc, l) => acc + (l.engineResult.amortizationEntry?.closingBalance ?? 0),
    0,
  )
  const warnings = perLine.flatMap((l) => l.engineResult.warnings)

  return serialize({
    contractId: input.contractId,
    result: perLine[0]?.engineResult ?? null,
    perLine,
    totalScheduledAmortizationDue,
    totalRebateApplied,
    totalShortfall,
    totalRemainingBalance,
    warnings,
    diagnostics: {},
  })
}

function evaluateLine(args: {
  item: NormalizedCapitalLineItem
  nestedConfig: Extract<
    TieInCapitalConfig["rebateEngine"],
    { type: "SPEND_REBATE" }
  >
  periodData: PeriodData
  periodNumber: number
  carriedForwardShortfall: number
  storedSchedule: readonly AmortizationEntry[]
}): TieInCapitalPerLineResult {
  const {
    item,
    nestedConfig,
    periodData,
    periodNumber,
    carriedForwardShortfall,
    storedSchedule,
  } = args

  const tieInConfig: TieInCapitalConfig = {
    type: "TIE_IN_CAPITAL",
    capitalCost: item.contractTotal,
    downPayment: item.initialSales,
    interestRate: item.interestRate,
    termMonths: item.termMonths,
    period: item.paymentCadence,
    shortfallHandling: "CARRY_FORWARD",
    rebateEngine: nestedConfig,
  }

  const engineResult = calculateTieInCapital(tieInConfig, periodData, {
    periodNumber,
    carriedForwardShortfall,
    storedSchedule,
  })

  return {
    lineItemId: item.id,
    lineDescription: item.description,
    engineResult,
  }
}

import type { COGMatchStatus, Prisma } from "@/lib/generated/prisma/client"
import type { MatchResult } from "@/lib/contracts/match"
import { computeCogSavings, type SavingsSuppressedReason } from "@/lib/cog/savings"

export type EnrichmentColumns = {
  matchStatus: COGMatchStatus
  contractId: string | null
  contractPrice: Prisma.Decimal | number | null
  isOnContract: boolean
  savingsAmount: Prisma.Decimal | number | null
  variancePercent: Prisma.Decimal | number | null
  uomMismatch: boolean
  savingsSuppressedReason: SavingsSuppressedReason | null
}

export type RecordForEnrichment = {
  quantity: number
  unitCost: number
}

const VARIANCE_CLAMP = 9999.99

export function enrichCOGRecord(
  result: MatchResult,
  record: RecordForEnrichment,
): EnrichmentColumns {
  switch (result.status) {
    case "unknown_vendor":
    case "off_contract_item":
    case "out_of_scope":
      return {
        matchStatus: result.status,
        contractId: null,
        contractPrice: null,
        isOnContract: false,
        savingsAmount: null,
        variancePercent: null,
        uomMismatch: false,
        savingsSuppressedReason: null,
      }

    case "on_contract": {
      const { savingsAmount, uomMismatch, suppressedReason } = computeCogSavings({
        contractPrice: result.contractPrice,
        unitCost: record.unitCost,
        quantity: record.quantity,
      })
      return {
        matchStatus: "on_contract",
        contractId: result.contractId,
        contractPrice: result.contractPrice,
        isOnContract: true,
        savingsAmount,
        variancePercent: 0,
        uomMismatch,
        savingsSuppressedReason: suppressedReason,
      }
    }

    case "price_variance": {
      const { savingsAmount, uomMismatch, suppressedReason } = computeCogSavings({
        contractPrice: result.contractPrice,
        unitCost: record.unitCost,
        quantity: record.quantity,
      })
      return {
        matchStatus: "price_variance",
        contractId: result.contractId,
        contractPrice: result.contractPrice,
        isOnContract: true,
        savingsAmount,
        variancePercent: Math.max(
          -VARIANCE_CLAMP,
          Math.min(VARIANCE_CLAMP, result.variancePercent),
        ),
        uomMismatch,
        savingsSuppressedReason: suppressedReason,
      }
    }
  }
}

export function enrichBatch(
  pairs: Array<{ result: MatchResult; record: RecordForEnrichment }>,
): EnrichmentColumns[] {
  return pairs.map(({ result, record }) => enrichCOGRecord(result, record))
}

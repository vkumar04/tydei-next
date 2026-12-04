import {
  AUTO_ACCRUAL_PREFIXES,
  isEngineAccrualNotes,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import { isRebateEarnedInWindow } from "@/lib/contracts/rebate-earned-filter"

type EnginePrefix = (typeof AUTO_ACCRUAL_PREFIXES)[number]

export const PREFIX_TO_INFERRED_TYPE: Record<EnginePrefix, string> = {
  "[auto-accrual]": "spend_rebate",
  "[auto-volume-accrual]": "volume_rebate",
  "[auto-po-accrual]": "po_rebate",
  "[auto-threshold-accrual]": "compliance_rebate",
  "[auto-invoice-accrual]": "payment_rebate",
  "[auto-carve-out-accrual]": "carve_out",
  "[auto-true-up]": "spend_rebate",
}

export function inferTypeFromNotes(notes: string | null): {
  termId: string | null
  fallbackType: string
} {
  if (!notes || !isEngineAccrualNotes(notes)) {
    return { termId: null, fallbackType: "manual" }
  }
  const prefix = AUTO_ACCRUAL_PREFIXES.find((p) => notes.startsWith(p))
  const match = notes.match(/term:([a-z0-9]+)/i)
  return {
    termId: match?.[1] ?? null,
    fallbackType: prefix ? PREFIX_TO_INFERRED_TYPE[prefix] : "manual",
  }
}

export interface RebateTypeBucket {
  termType: string
  earned: number
  collected: number
  rowCount: number
  contractCount: number
  inferred: boolean
}

interface DecimalLike {
  toString(): string
}

export interface RebateRowForBucket {
  contractId: string
  payPeriodEnd: Date | string | null | undefined
  rebateEarned: DecimalLike | number | string | null | undefined
  rebateCollected: DecimalLike | number | string | null | undefined
  collectionDate: Date | string | null | undefined
  notes: string | null
}

export function rebateRowTermType(
  notes: string | null,
  termTypeById: Map<string, string>,
): { termType: string; inferred: boolean } {
  const inferred = inferTypeFromNotes(notes)
  if (inferred.termId && termTypeById.has(inferred.termId)) {
    return { termType: termTypeById.get(inferred.termId)!, inferred: false }
  }
  return { termType: inferred.fallbackType, inferred: true }
}

export function bucketRebatesByType(
  rebates: RebateRowForBucket[],
  termTypeById: Map<string, string>,
  sumCollected: (rows: RebateRowForBucket[]) => number,
  asOf: Date = new Date(),
  earnedBasis: "ended_periods" | "every_row" = "ended_periods",
): RebateTypeBucket[] {
  const buckets = new Map<
    string,
    {
      earned: number
      collected: number
      rowCount: number
      contracts: Set<string>
      inferred: boolean
    }
  >()
  for (const r of rebates) {
    const { termType, inferred: isInferred } = rebateRowTermType(r.notes, termTypeById)
    const bucket = buckets.get(termType) ?? {
      earned: 0,
      collected: 0,
      rowCount: 0,
      contracts: new Set<string>(),
      inferred: false,
    }
    if (earnedBasis === "every_row" || isRebateEarnedInWindow(r, null, asOf)) {
      bucket.earned += Number(r.rebateEarned ?? 0)
    }
    bucket.collected += sumCollected([r])
    bucket.rowCount += 1
    bucket.contracts.add(r.contractId)
    if (isInferred) bucket.inferred = true
    buckets.set(termType, bucket)
  }

  const result: RebateTypeBucket[] = []
  for (const [termType, b] of buckets.entries()) {
    result.push({
      termType,
      earned: b.earned,
      collected: b.collected,
      rowCount: b.rowCount,
      contractCount: b.contracts.size,
      inferred: b.inferred,
    })
  }
  result.sort((a, b) => b.earned - a.earned)
  return result
}

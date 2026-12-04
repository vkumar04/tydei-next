import {
  AUTO_ACCRUAL_PREFIXES,
  isEngineAccrualNotes,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesInWindow,
} from "@/lib/contracts/rebate-earned-filter"
import { sumCollectedOnRebatesEarnedInWindow } from "@/lib/contracts/rebate-collected-filter"
import { sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"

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
    if (isRebateEarnedInWindow(r, null, asOf)) {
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

export interface RebateTypeWindowBucket extends RebateTypeBucket {
  outstanding: number
}

export function bucketRebatesByTypeInWindow(
  rebates: readonly RebateRowForBucket[],
  termTypeById: Map<string, string>,
  rangeStart: Date,
  asOf: Date,
): RebateTypeWindowBucket[] {
  const groups = new Map<string, { rows: RebateRowForBucket[]; inferred: boolean }>()
  for (const r of rebates) {
    if (!isRebateEarnedInWindow(r, rangeStart, asOf)) continue
    const { termType, inferred } = rebateRowTermType(r.notes, termTypeById)
    const group = groups.get(termType) ?? { rows: [], inferred: false }
    group.rows.push(r)
    if (inferred) group.inferred = true
    groups.set(termType, group)
  }
  const result: RebateTypeWindowBucket[] = []
  for (const [termType, g] of groups.entries()) {
    result.push({
      termType,
      earned: sumEarnedRebatesInWindow(g.rows, rangeStart, asOf),
      collected: sumCollectedOnRebatesEarnedInWindow(g.rows, rangeStart, asOf),
      outstanding: sumOutstandingRebates(g.rows, asOf),
      rowCount: g.rows.length,
      contractCount: new Set(g.rows.map((r) => r.contractId)).size,
      inferred: g.inferred,
    })
  }
  result.sort((a, b) => b.earned - a.earned)
  return result
}

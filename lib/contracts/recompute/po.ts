// Charles audit round-10 BLOCKER: removed "use server" — internal
// helper consumed by recomputeAccrualForContract (which gates auth +
// ownership). Pre-fix the directive auto-registered the export as an
// RPC entry point that any caller could invoke with arbitrary
// contractId/facilityId to delete/insert Rebate rows on a foreign
// tenant.

/**
 * PO rebate accrual writer (Charles 2026-04-25).
 *
 * Counts PurchaseOrder rows attached to the contract (or matching the
 * contract's vendor at the contract's facility) within the term's
 * evaluation period and applies the term's tier ladder, where tier
 * thresholds are PO COUNTS and `rebateValue` is dollars-per-PO at the
 * achieved tier. Mirrors `recompute-volume-accrual.ts` in shape.
 *
 * v1 scope:
 *   - Counts POs whose `vendorId === contract.vendorId` AND
 *     `facilityId === contract's facility scope` AND `orderDate` falls
 *     in the term's evaluation period bucket.
 *   - Status filter: include `submitted | approved | received` (ignore
 *     `draft` and `cancelled`).
 *   - Cumulative or marginal honored from `term.rebateMethod`.
 *   - Idempotent via `[auto-po-accrual] term:<id>` notes prefix.
 *
 * v2 captured in rebate-engine-map.md:
 *   - Per-PO baseline (e.g. "rebate only on POs above $X").
 *   - Multi-vendor / GPO PO aggregation.
 */
import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import {
  noAccrualWrite,
  persistTermAccrualWrite,
  type AccrualWrite,
} from "@/lib/contracts/recompute/accrual-write"
import type { RebateTier } from "@/lib/rebates/engine/types"
import { determineTier } from "@/lib/rebates/engine/shared/determine-tier"

// bugs.rtfd 2026-06-12 R1: prefix now lives in the shared family
// module so recomputeAccrualForContract's upfront wipe can cover
// every writer's rows (term-type edits left the prior writer's
// rows immortal — volume math 38,775 + stale 26,751 = 65,526).
import { AUTO_PO_PREFIX } from "@/lib/contracts/recompute/auto-accrual-prefixes"
import {
  loadPreservedCollectedPeriods,
  periodKey,
} from "@/lib/contracts/recompute/preserved-collected"

interface PoRebateTermLike {
  id: string
  rebateMethod: string | null
  evaluationPeriod: string | null
  effectiveStart: Date | null
  effectiveEnd: Date | null
  tiers: Array<{
    tierNumber: number
    tierName: string | null
    spendMin: unknown
    spendMax: unknown
    rebateValue: unknown
  }>
}

function widthMonths(eval_: string | null): number {
  switch (eval_) {
    case "monthly":
      return 1
    case "quarterly":
      return 3
    case "semi_annual":
      return 6
    case "annual":
    default:
      return 12
  }
}

function addMonthsUTC(d: Date, n: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1))
}

// TODO (Charles canonical engine wiring 2026-05-05): the canonical
// `calculateRebate(VOLUME_REBATE)` engine treats `rebateValue` as
// percent and divides by 100; PO tiers store dollars-per-PO. Wiring
// here would require either a new engine flag or a per-tier scaling
// pass that multiplies by 100 to undo the engine's /100. Skipped per
// "DO NOT change engine math; just call it." (audit gap #1).
function computePoRebate(
  count: number,
  tiers: RebateTier[],
  method: "cumulative" | "marginal",
): number {
  if (count <= 0 || tiers.length === 0) return 0
  if (method === "marginal") {
    let total = 0
    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i]
      if (count <= t.thresholdMin) break
      const next = tiers[i + 1]
      const upper = next ? next.thresholdMin : Infinity
      const inThisTier = Math.max(0, Math.min(count, upper) - t.thresholdMin)
      total += inThisTier * t.rebateValue
    }
    return total
  }
  // cumulative: achieved tier's $/PO × total PO count.
  const achieved = determineTier(count, tiers, "EXCLUSIVE")
  if (!achieved) return 0
  return count * achieved.rebateValue
}

export async function computePoAccrualForTerm(input: {
  contractId: string
  vendorId: string
  /**
   * #2 (Vick 2026-05-31): full participating vendor set for grouped
   * contracts. When present, PO matching spans all of them; falls back to
   * [vendorId] so existing callers are unchanged.
   */
  vendorIds?: string[]
  facilityId: string
  contractEffectiveDate: Date
  contractExpirationDate: Date
  /**
   * Bug #16 (2026-05-24): when the parent contract is tie-in, every
   * auto-accrual row is system-stamped with collectionDate = periodEnd
   * (no user-collect workflow exists for tie-in). Set this true so the
   * delete filter wipes ALL auto-accrual rows for this term — not just
   * uncollected ones. Without this, Recompute is non-idempotent.
   */
  isTieIn?: boolean
  term: PoRebateTermLike
}): Promise<AccrualWrite> {
  const { contractId, vendorId, facilityId, term, isTieIn } = input
  const vendorIds = input.vendorIds ?? (vendorId ? [vendorId] : [])

  const today = new Date()
  const start = new Date(
    Math.max(
      input.contractEffectiveDate.getTime(),
      term.effectiveStart?.getTime() ?? -Infinity,
    ),
  )
  // Push date-only bounds to end-of-day so a period whose periodEnd
  // is the same calendar day as the contract expiration still counts
  // as in-window (Charles 2026-04-25 — same fix as the threshold
  // and volume writers).
  const endOfDay = (d: Date) =>
    new Date(
      Date.UTC(
        d.getUTCFullYear(),
        d.getUTCMonth(),
        d.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    )
  const end = new Date(
    Math.min(
      today.getTime(),
      endOfDay(input.contractExpirationDate).getTime(),
      term.effectiveEnd ? endOfDay(term.effectiveEnd).getTime() : Infinity,
    ),
  )
  if (end.getTime() <= start.getTime()) {
    return noAccrualWrite()
  }

  // Load every qualifying PO: matching vendor + facility + within
  // window + countable status. Bucketing into evaluation periods is
  // done in memory below.
  const purchaseOrders = await prisma.purchaseOrder.findMany({
    where: {
      vendorId: { in: vendorIds },
      facilityId,
      orderDate: { gte: start, lte: end },
      // POStatus enum: draft | pending | approved | sent | completed | cancelled.
      // Count anything that's been acted on (not draft, not cancelled).
      status: { in: ["pending", "approved", "sent", "completed"] },
    },
    select: { id: true, orderDate: true },
  })

  const tiers: RebateTier[] = term.tiers
    .map((t) => ({
      tierNumber: t.tierNumber,
      tierName: t.tierName,
      thresholdMin: Number(t.spendMin ?? 0),
      thresholdMax:
        t.spendMax === null || t.spendMax === undefined
          ? null
          : Number(t.spendMax),
      rebateValue: Number(t.rebateValue ?? 0),
    }))
    .sort((a, b) => a.thresholdMin - b.thresholdMin)
  const method: "cumulative" | "marginal" =
    term.rebateMethod === "marginal" ? "marginal" : "cumulative"

  // Bucket PO counts by evaluation period.
  const width = widthMonths(term.evaluationPeriod)
  const firstWindowStart = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1),
  )
  type BucketResult = {
    periodStart: Date
    periodEnd: Date
    count: number
    rebateEarned: number
  }
  const results: BucketResult[] = []
  let cursor = firstWindowStart
  for (let iter = 0; iter < 200; iter++) {
    const next = addMonthsUTC(cursor, width)
    const periodEnd = new Date(next.getTime() - 1)
    if (periodEnd.getTime() > end.getTime()) break
    const count = purchaseOrders.filter((p) => {
      const t = p.orderDate.getTime()
      return t >= cursor.getTime() && t <= periodEnd.getTime()
    }).length
    results.push({
      periodStart: cursor,
      periodEnd,
      count,
      rebateEarned: computePoRebate(count, tiers, method),
    })
    cursor = next
  }

  // Idempotent persist: delete prior auto-po rows for THIS term
  // (preserve user-collected rows via collectionDate filter).
  const termPrefix = `${AUTO_PO_PREFIX} term:${term.id}`
  const wipe: Prisma.RebateWhereInput = {
    contractId,
    notes: { startsWith: termPrefix },
    // Bug #16: tie-in contracts auto-stamp collectionDate, so the
    // collectionDate=null gate would never match. Drop the gate when
    // the parent contract is tie-in.
    ...(isTieIn ? {} : { collectionDate: null }),
  }

  // Windows already covered by a COLLECTED row. Those rows survive the delete
  // above (it spares collectionDate != null), so re-inserting their window
  // duplicates them permanently — 2026-07-29 math audit.
  const preservedCollected = await loadPreservedCollectedPeriods(
    contractId,
    termPrefix,
    isTieIn,
  )

  let sumEarned = 0
  const toInsert: Array<{
    contractId: string
    facilityId: string
    rebateEarned: number
    rebateCollected: number
    payPeriodStart: Date
    payPeriodEnd: Date
    collectionDate: Date | null
    notes: string
  }> = []
  for (const r of results) {
    if (r.rebateEarned <= 0 && r.count <= 0) continue
    // Skip a window a COLLECTED row already covers — see the load above.
    if (preservedCollected.has(periodKey(r.periodStart, r.periodEnd))) continue
    sumEarned += r.rebateEarned
    toInsert.push({
      contractId,
      facilityId,
      rebateEarned: r.rebateEarned,
      // See carve-out.ts:248 — tie-in has no separate user-collect
      // step; stamping collectionDate=payPeriodEnd at accrual IS the
      // collection event so the rebate flows into "applied to capital".
      rebateCollected: isTieIn ? r.rebateEarned : 0,
      payPeriodStart: r.periodStart,
      payPeriodEnd: r.periodEnd,
      collectionDate: isTieIn ? r.periodEnd : null,
      notes: `${termPrefix} · ${r.count} POs · $${r.rebateEarned.toFixed(2)}`,
    })
  }

  return { wipe, rows: toInsert, sumEarned }
}

export async function recomputePoAccrualForTerm(
  input: Parameters<typeof computePoAccrualForTerm>[0],
): Promise<{ inserted: number; sumEarned: number }> {
  return persistTermAccrualWrite(input.contractId, await computePoAccrualForTerm(input))
}

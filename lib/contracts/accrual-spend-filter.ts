import { prisma } from "@/lib/db"
import type { COGMatchStatus, Prisma } from "@/lib/generated/prisma/client"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"

export const ACCRUAL_SPEND_MATCH_STATUSES: readonly COGMatchStatus[] = [
  "on_contract",
  "price_variance",
] as const

export type SpendBasis = "accrual" | "contract"

export interface AccrualSpendScope {
  id: string
  vendorIds: readonly string[]
}

export function accrualSpendWhere(scope: AccrualSpendScope): Prisma.COGRecordWhereInput {
  return {
    vendorId: { in: [...scope.vendorIds] },
    OR: [{ contractId: null }, { contractId: scope.id }],
  }
}

export function isAccrualSpendRow(
  row: { contractId: string | null; vendorId?: string | null },
  scope: AccrualSpendScope,
): boolean {
  if (row.contractId !== null && row.contractId !== scope.id) return false
  return row.vendorId != null && scope.vendorIds.includes(row.vendorId)
}

export function contractTaggedSpendWhere(contractId: string): Prisma.COGRecordWhereInput {
  return {
    contractId,
    matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
  }
}

export function isContractTaggedSpendRow(
  row: { contractId: string | null; matchStatus: COGMatchStatus | string },
  contractId: string,
): boolean {
  return (
    row.contractId === contractId &&
    (ACCRUAL_SPEND_MATCH_STATUSES as readonly string[]).includes(row.matchStatus)
  )
}

export function spendBasisWhere(
  basis: SpendBasis,
  scope: AccrualSpendScope,
): Prisma.COGRecordWhereInput {
  return basis === "accrual" ? accrualSpendWhere(scope) : contractTaggedSpendWhere(scope.id)
}

export function effectiveSpendBasis(
  requested: SpendBasis,
  callerFacilityId: string | null,
): SpendBasis {
  return callerFacilityId === null ? "contract" : requested
}

export function spendBasisForCaller(callerFacilityId: string | null): SpendBasis {
  return effectiveSpendBasis("accrual", callerFacilityId)
}

export function carveOutBasisWhere(
  contractId: string,
  vendorIds: readonly string[],
): Prisma.COGRecordWhereInput {
  return {
    OR: [
      { contractId },
      ...(vendorIds.length
        ? [{ contractId: null, vendorId: { in: [...vendorIds] } }]
        : []),
    ],
    matchStatus: { in: [...ACCRUAL_SPEND_MATCH_STATUSES] },
  }
}

export interface CarveOutSpendExclusion {
  skuKeys: ReadonlySet<string>
  windows: readonly { startMs: number; endMs: number }[]
}

export interface CarveOutTermWindow {
  termType: string
  effectiveStart: Date | null
  effectiveEnd: Date | null
}

export function carveOutSpendExclusionFrom(
  terms: readonly CarveOutTermWindow[],
  carvedSkus: readonly (string | null)[],
): CarveOutSpendExclusion | null {
  const carveTerms = terms.filter((t) => t.termType === "carve_out")
  if (carveTerms.length === 0) return null
  const skuKeys = new Set(
    carvedSkus.map((s) => normalizeSku(s)).filter((k) => k !== ""),
  )
  if (skuKeys.size === 0) return null
  return {
    skuKeys,
    windows: carveTerms.map((t) => ({
      startMs: t.effectiveStart ? t.effectiveStart.getTime() : -Infinity,
      endMs: t.effectiveEnd ? endOfDayUTC(t.effectiveEnd).getTime() : Infinity,
    })),
  }
}

export async function loadCarveOutSpendExclusion(
  contractId: string,
  terms: readonly CarveOutTermWindow[],
): Promise<CarveOutSpendExclusion | null> {
  if (!terms.some((t) => t.termType === "carve_out")) return null
  const pricing = await prisma.contractPricing.findMany({
    where: { contractId, carveOutPercent: { not: null } },
    select: { vendorItemNo: true },
  })
  return carveOutSpendExclusionFrom(
    terms,
    pricing.map((p) => p.vendorItemNo),
  )
}

export function isCarvedOutSpendRow(
  row: { vendorItemNo?: string | null; transactionDate: Date | null },
  exclusion: CarveOutSpendExclusion | null,
): boolean {
  if (!exclusion || !row.transactionDate) return false
  if (!exclusion.skuKeys.has(normalizeSku(row.vendorItemNo))) return false
  const t = row.transactionDate.getTime()
  return exclusion.windows.some((w) => t >= w.startMs && t <= w.endMs)
}

export function excludeCarvedOutSpend<
  T extends { vendorItemNo?: string | null; transactionDate: Date | null },
>(rows: readonly T[], exclusion: CarveOutSpendExclusion | null): T[] {
  if (!exclusion) return [...rows]
  return rows.filter((r) => !isCarvedOutSpendRow(r, exclusion))
}

export function spendWithin(
  rows: ReadonlyArray<{
    transactionDate: Date | null
    extendedPrice: unknown
    category?: string | null
  }>,
  categories: ReadonlySet<string> | null,
  from: Date,
  to: Date,
): number {
  const fromMs = from.getTime()
  const toMs = to.getTime()
  let sum = 0
  for (const r of rows) {
    const d = r.transactionDate
    if (!d) continue
    const t = d.getTime()
    if (t < fromMs || t > toMs) continue
    if (categories && !categories.has(r.category ?? "")) continue
    sum += r.extendedPrice == null ? 0 : Number(r.extendedPrice)
  }
  return sum
}

export function latestSpendDateWithin(
  rows: ReadonlyArray<{
    transactionDate: Date | null
    category?: string | null
  }>,
  categories: ReadonlySet<string> | null,
  from: Date,
  to: Date,
): Date | null {
  const fromMs = from.getTime()
  const toMs = to.getTime()
  let latest = -Infinity
  for (const r of rows) {
    const d = r.transactionDate
    if (!d) continue
    const t = d.getTime()
    if (t < fromMs || t > toMs || t <= latest) continue
    if (categories && !categories.has(r.category ?? "")) continue
    latest = t
  }
  return Number.isFinite(latest) ? new Date(latest) : null
}

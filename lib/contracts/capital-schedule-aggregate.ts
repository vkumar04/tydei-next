import { buildTieInAmortizationSchedule } from "@/lib/rebates/engine/amortization"
import type { AmortizationEntry } from "@/lib/rebates/engine/types"
import type { NormalizedCapitalLineItem } from "@/lib/contracts/capital-line-items"
import type { CollectedRebateLike } from "@/lib/contracts/rebate-collected-filter"

export type Cadence = "monthly" | "quarterly" | "semi_annual" | "annual"

const CADENCES: readonly string[] = ["monthly", "quarterly", "semi_annual", "annual"]
export function toCadence(s: string | null | undefined): Cadence | undefined {
  return s && CADENCES.includes(s) ? (s as Cadence) : undefined
}

export function monthsPerPeriod(p: "monthly" | "quarterly" | "semi_annual" | "annual"): number {
  switch (p) {
    case "monthly":
      return 1
    case "quarterly":
      return 3
    case "semi_annual":
      return 6
    case "annual":
      return 12
  }
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date)
  d.setMonth(d.getMonth() + months)
  return d
}

export function aggregatePerItemSchedules(
  items: ReadonlyArray<NormalizedCapitalLineItem>,
  cadenceOverride?: Cadence,
): { entries: AmortizationEntry[]; period: Cadence } {
  if (items.length === 0) return { entries: [], period: "monthly" }
  const totalFinanced = items.reduce(
    (acc, i) => acc + Math.max(0, i.contractTotal - i.initialSales),
    0,
  )
  if (totalFinanced <= 0) return { entries: [], period: "monthly" }

  const cadences = new Set(items.map((i) => i.paymentCadence))
  const period: Cadence =
    cadenceOverride ??
    (cadences.has("monthly")
      ? "monthly"
      : cadences.has("quarterly")
        ? "quarterly"
        : cadences.has("semi_annual")
          ? "semi_annual"
          : "annual")
  const stepMonths = monthsPerPeriod(period)

  const totalMonths = Math.max(...items.map((i) => i.termMonths))
  const totalPeriods = Math.ceil(totalMonths / stepMonths)
  const combined = Array.from({ length: totalPeriods }, (_, i) => ({
    periodNumber: i + 1,
    openingBalance: 0,
    interestCharge: 0,
    principalDue: 0,
    amortizationDue: 0,
    closingBalance: 0,
  }))

  for (const item of items) {
    const itemFinanced = Math.max(0, item.contractTotal - item.initialSales)
    if (itemFinanced <= 0 || item.termMonths <= 0) continue
    const itemCadence = cadenceOverride ?? item.paymentCadence
    const sched = buildTieInAmortizationSchedule({
      capitalCost: itemFinanced,
      interestRate: item.interestRate,
      termMonths: item.termMonths,
      period: itemCadence,
    })
    const itemStep = monthsPerPeriod(itemCadence)
    let lastClosing = itemFinanced
    let scheduleIdx = 0
    for (let p = 0; p < combined.length; p++) {
      const monthsAtEndOfPeriod = (p + 1) * stepMonths
      const target = combined[p]
      target.openingBalance += lastClosing
      while (
        scheduleIdx < sched.length &&
        sched[scheduleIdx].periodNumber * itemStep <= monthsAtEndOfPeriod
      ) {
        const row = sched[scheduleIdx]
        target.interestCharge += row.interestCharge
        target.principalDue += row.principalDue
        target.amortizationDue += row.amortizationDue
        lastClosing = row.closingBalance
        scheduleIdx += 1
      }
      target.closingBalance += lastClosing
    }
  }

  return { entries: combined, period }
}

export function bucketCollectionsByPeriod(
  rebates: ReadonlyArray<CollectedRebateLike>,
  start: Date,
  entryCount: number,
  monthsStep: number,
): Map<number, number> {
  const collectionsByPeriod = new Map<number, number>()
  for (const r of rebates) {
    if (!r.collectionDate) continue
    const collectedMs = new Date(r.collectionDate).getTime()
    const startMs = start.getTime()
    if (collectedMs < startMs) continue
    const monthsSinceStart =
      (collectedMs - startMs) / (1000 * 60 * 60 * 24 * 30.4375)
    const periodNumber = Math.max(
      1,
      Math.min(entryCount, Math.ceil(monthsSinceStart / monthsStep)),
    )
    const prior = collectionsByPeriod.get(periodNumber) ?? 0
    collectionsByPeriod.set(
      periodNumber,
      prior + Number(r.rebateCollected ?? 0),
    )
  }
  return collectionsByPeriod
}

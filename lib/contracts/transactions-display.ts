import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import {
  isRebateAdjustmentRow,
  sumOutstandingRebates,
} from "@/lib/contracts/rebate-outstanding"

export interface PeriodRow {
  id: string
  periodStart: string
  periodEnd: string
  totalSpend: number
  rebateEarned: number
  rebateCollected: number
  tierAchieved: number | null
  source?: "period" | "rebate"
  collectionDate?: string | null
  notes?: string | null
  createdAt?: string | null
}

export function rebateCollectedForRow(row: PeriodRow): number {
  return row.collectionDate ? row.rebateCollected : 0
}

export function displayedCollected(row: PeriodRow): number {
  if (row.source !== "rebate") return 0
  return sumCollectedRebates([
    {
      collectionDate: row.collectionDate ?? null,
      rebateCollected: row.rebateCollected,
    },
  ])
}

export function sumDisplayedCollected(rows: readonly PeriodRow[]): number {
  return sumCollectedRebates(
    rows
      .filter((r) => r.source === "rebate")
      .map((r) => ({
        collectionDate: r.collectionDate ?? null,
        rebateCollected: r.rebateCollected,
      })),
  )
}

export type LedgerCollectionStatus = "collected" | "adjustment" | "pending" | "overdue"

function ledgerRowAsRebate(row: PeriodRow) {
  return {
    payPeriodEnd: row.periodEnd,
    rebateEarned: row.rebateEarned,
    collectionDate: row.collectionDate ?? null,
    rebateCollected: row.rebateCollected,
  }
}

export function ledgerRowPeriodEnded(row: PeriodRow, today: Date = new Date()): boolean {
  const end = new Date(row.periodEnd)
  return !Number.isNaN(end.getTime()) && end.getTime() <= today.getTime()
}

export function ledgerRowOutstanding(row: PeriodRow, today: Date = new Date()): number {
  const rebate = ledgerRowAsRebate(row)
  if (!isRebateAdjustmentRow(rebate) && !ledgerRowPeriodEnded(row, today)) return 0
  return sumOutstandingRebates([rebate], today)
}

export function sumLedgerOutstanding(
  rows: readonly PeriodRow[],
  today: Date = new Date(),
): number {
  return sumOutstandingRebates(rows.map(ledgerRowAsRebate), today)
}

export function ledgerCollectionStatus(
  row: PeriodRow,
  today: Date = new Date(),
): LedgerCollectionStatus {
  if (row.collectionDate) return "collected"
  if (isRebateAdjustmentRow(ledgerRowAsRebate(row))) return "adjustment"
  if (new Date(row.periodEnd) < today && row.rebateEarned > 0) return "overdue"
  return "pending"
}

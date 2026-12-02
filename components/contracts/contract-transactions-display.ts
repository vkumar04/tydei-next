export interface LedgerRow {
  id: string
  periodStart: string
  periodEnd: string
  totalSpend: number
  rebateEarned: number
  rebateCollected: number
  tierAchieved: number | null
  collectionDate: string | null
  notes: string | null
  createdAt: string | null
}

export function mapRebateRowsToLedger(
  rebates: ReadonlyArray<Record<string, unknown>>,
): LedgerRow[] {
  const rows = rebates.map((r) => ({
    id: r.id as string,
    periodStart: r.payPeriodStart as string,
    periodEnd: r.payPeriodEnd as string,
    totalSpend: 0,
    rebateEarned: Number(r.rebateEarned ?? 0),
    rebateCollected: Number(r.rebateCollected ?? 0),
    tierAchieved: null,
    collectionDate: (r.collectionDate as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    createdAt: (r.createdAt as string | null) ?? null,
  }))
  return rows.sort(
    (a, b) => new Date(b.periodEnd).getTime() - new Date(a.periodEnd).getTime(),
  )
}

export function shouldRenderEmptyState(rows: ReadonlyArray<LedgerRow>): boolean {
  return rows.length === 0
}

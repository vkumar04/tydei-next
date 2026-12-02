export type MinAnnualPurchaseValue = number | { toString(): string } | null

export interface MinAnnualPurchaseTerm {
  minimumPurchaseCommitment: MinAnnualPurchaseValue
  spendBaseline: MinAnnualPurchaseValue
}

export interface MinAnnualPurchaseSelection {
  value: number | null
  source: "commitment" | "baseline" | null
  commitmentCount: number
}

export function selectMinAnnualPurchase(
  terms: ReadonlyArray<MinAnnualPurchaseTerm>,
): MinAnnualPurchaseSelection {
  let value: number | null = null
  let source: "commitment" | "baseline" | null = null
  let commitmentCount = 0

  for (const t of terms) {
    if (t.minimumPurchaseCommitment == null) continue
    const n = Number(t.minimumPurchaseCommitment)
    if (!Number.isFinite(n) || n <= 0) continue
    commitmentCount++
    if (value == null || n < value) {
      value = n
      source = "commitment"
    }
  }

  if (value == null) {
    for (const t of terms) {
      if (t.spendBaseline == null) continue
      const n = Number(t.spendBaseline)
      if (!Number.isFinite(n) || n <= 0) continue
      if (value == null || n < value) {
        value = n
        source = "baseline"
      }
    }
  }

  return { value, source, commitmentCount }
}

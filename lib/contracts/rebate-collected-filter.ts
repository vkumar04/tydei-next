interface DecimalLike {
  toString(): string
}

export interface CollectedRebateLike {
  collectionDate: Date | string | null | undefined
  rebateCollected: DecimalLike | number | string | null | undefined
}

export function sumCollectedRebates(
  rebates: readonly CollectedRebateLike[],
): number {
  return rebates.reduce(
    (sum, r) =>
      r.collectionDate != null ? sum + Number(r.rebateCollected ?? 0) : sum,
    0,
  )
}

export function sumCollectedRebatesInWindow(
  rebates: readonly CollectedRebateLike[],
  start: Date | null,
  end: Date,
): number {
  return sumCollectedRebates(
    rebates.filter((r) => {
      if (r.collectionDate == null) return false
      const d =
        r.collectionDate instanceof Date
          ? r.collectionDate
          : new Date(r.collectionDate)
      if (Number.isNaN(d.getTime())) return false
      if (d > end) return false
      return start === null || d >= start
    }),
  )
}

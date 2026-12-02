export function isAwaitingReview(row: { status: string }): boolean {
  return row.status === "submitted"
}

export function filterAwaitingReview<T extends { status: string }>(
  rows: readonly T[] | undefined,
): T[] {
  return (rows ?? []).filter(isAwaitingReview)
}

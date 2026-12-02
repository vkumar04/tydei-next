export type CaseSortField =
  | "dateOfSurgery"
  | "caseNumber"
  | "surgeonName"
  | "totalSpend"
  | "totalReimbursement"
  | "margin"
  | "marginPercent"

export type SortDirection = "asc" | "desc"

interface MinCase {
  dateOfSurgery: Date
  caseNumber: string
  surgeonName: string | null
  totalSpend: number
  totalReimbursement: number
}

function marginOf(c: MinCase): number {
  return c.totalReimbursement - c.totalSpend
}

function marginPercentOf(c: MinCase): number {
  if (c.totalReimbursement === 0) return 0
  return ((c.totalReimbursement - c.totalSpend) / c.totalReimbursement) * 100
}

export function sortCases<T extends MinCase>(
  cases: T[],
  field: CaseSortField,
  direction: SortDirection,
): T[] {
  const dir = direction === "asc" ? 1 : -1

  const decorated = cases.map((c, i) => ({ c, i }))

  decorated.sort((a, b) => {
    const cmp = compareField(a.c, b.c, field, direction)
    if (cmp !== 0) return cmp
    return a.i - b.i
  })

  void dir

  return decorated.map((d) => d.c)
}

function compareField(
  a: MinCase,
  b: MinCase,
  field: CaseSortField,
  direction: SortDirection,
): number {
  const dir = direction === "asc" ? 1 : -1

  switch (field) {
    case "dateOfSurgery":
      return (a.dateOfSurgery.getTime() - b.dateOfSurgery.getTime()) * dir
    case "caseNumber":
      return compareStrings(a.caseNumber, b.caseNumber) * dir
    case "surgeonName":
      return compareNullableString(a.surgeonName, b.surgeonName, direction)
    case "totalSpend":
      return (a.totalSpend - b.totalSpend) * dir
    case "totalReimbursement":
      return (a.totalReimbursement - b.totalReimbursement) * dir
    case "margin":
      return (marginOf(a) - marginOf(b)) * dir
    case "marginPercent":
      return (marginPercentOf(a) - marginPercentOf(b)) * dir
  }
}

function compareStrings(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

function compareNullableString(
  a: string | null,
  b: string | null,
  direction: SortDirection,
): number {
  const aNull = a === null
  const bNull = b === null

  if (aNull && bNull) return 0
  if (aNull) return direction === "asc" ? 1 : -1
  if (bNull) return direction === "asc" ? -1 : 1

  const cmp = compareStrings(a as string, b as string)
  return direction === "asc" ? cmp : -cmp
}

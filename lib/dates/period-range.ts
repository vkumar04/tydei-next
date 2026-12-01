export const PERIOD_RANGES = ["mtd", "qtd", "ytd", "all"] as const

export type PeriodRange = (typeof PERIOD_RANGES)[number]

export const PERIOD_RANGE_LABELS: Record<PeriodRange, string> = {
  mtd: "Month to Date",
  qtd: "Quarter to Date",
  ytd: "Year to Date",
  all: "All Time",
}

export function isPeriodRange(value: unknown): value is PeriodRange {
  return (
    typeof value === "string" &&
    (PERIOD_RANGES as readonly string[]).includes(value)
  )
}

export function getPeriodRangeStart(
  range: PeriodRange,
  asOf: Date = new Date(),
): Date | null {
  const year = asOf.getFullYear()
  const month = asOf.getMonth()
  switch (range) {
    case "mtd":
      return new Date(year, month, 1)
    case "qtd":
      return new Date(year, month - (month % 3), 1)
    case "ytd":
      return new Date(year, 0, 1)
    case "all":
      return null
  }
}

export const MARKET_SHARE_RANGES = ["ytd", "qtd", "12m", "all"] as const

export type MarketShareRange = (typeof MARKET_SHARE_RANGES)[number]

export const MARKET_SHARE_RANGE_LABELS: Record<MarketShareRange, string> = {
  ytd: "Year to Date",
  qtd: "Quarter to Date",
  "12m": "Last 12 Months",
  all: "All Time",
}

export function isMarketShareRange(value: unknown): value is MarketShareRange {
  return (
    typeof value === "string" &&
    (MARKET_SHARE_RANGES as readonly string[]).includes(value)
  )
}

export interface MarketShareWindow {
  dateFrom?: string
  dateTo: string
}

export function marketShareWindow(
  range: MarketShareRange,
  now: Date,
): MarketShareWindow {
  const dateTo = now.toISOString()
  const year = now.getFullYear()
  const month = now.getMonth()
  switch (range) {
    case "ytd":
      return { dateFrom: new Date(year, 0, 1).toISOString(), dateTo }
    case "qtd":
      return { dateFrom: new Date(year, month - (month % 3), 1).toISOString(), dateTo }
    case "12m":
      return {
        dateFrom: new Date(year, month - 12, now.getDate()).toISOString(),
        dateTo,
      }
    case "all":
      return { dateTo }
  }
}

export interface DateSpan {
  from: Date
  to: Date
}

export function priorEqualLengthWindow(span: DateSpan): DateSpan | null {
  const length = span.to.getTime() - span.from.getTime()
  if (!(length > 0)) return null
  return {
    from: new Date(span.from.getTime() - length),
    to: new Date(span.from.getTime() - 1),
  }
}

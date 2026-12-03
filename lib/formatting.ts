import { EVERGREEN_MS } from "@/lib/contracts/evergreen"

const currencyFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

const currencyFormatterPrecise = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export function formatCurrency(value: number, precise = false): string {
  const scale = precise ? 100 : 1
  const shown = Math.abs(value * scale) < 0.5 ? 0 : value
  return precise
    ? currencyFormatterPrecise.format(shown)
    : currencyFormatter.format(shown)
}

export function formatCurrencyIn(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value)
  } catch {
    return formatCurrency(value, true)
  }
}

export function formatCalendarDate(
  date: string | Date | null | undefined,
): string {
  if (date === null || date === undefined || date === "") return "—"
  const d = new Date(date)
  if (isNaN(d.getTime())) return "—"
  if (d.getTime() === EVERGREEN_MS) return "Evergreen"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(d)
}

export function formatDate(
  date: string | Date | null | undefined,
): string {
  if (date === null || date === undefined || date === "") return "—"
  const d = new Date(date)
  if (isNaN(d.getTime())) return "—"
  if (d.getTime() === EVERGREEN_MS) return "Evergreen"
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(d)
}

export function formatDateRange(
  start: string | Date,
  end: string | Date,
): string {
  return `${formatCalendarDate(start)} – ${formatCalendarDate(end)}`
}

export function formatPercent(value: number, decimals = 1): string {
  return `${value.toFixed(decimals)}%`
}

const integerFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
})

export function formatNumber(value: number): string {
  return integerFormatter.format(value)
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value)
}

export function formatCompactCurrency(
  value: number,
  { kDecimals = 0, mDecimals = 1 }: { kDecimals?: number; mDecimals?: number } = {},
): string {
  if (!Number.isFinite(value)) return "$0"
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(mDecimals)}M`
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(kDecimals)}K`
  return formatCurrency(value)
}

export function formatSignedPercent(value: number, decimals = 1): string {
  const rounded = Number.isFinite(value) ? Number(value.toFixed(decimals)) : 0
  if (rounded === 0) return `${(0).toFixed(decimals)}%`
  return `${rounded > 0 ? "+" : "-"}${Math.abs(rounded).toFixed(decimals)}%`
}

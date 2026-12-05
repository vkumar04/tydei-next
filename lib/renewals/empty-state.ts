import { formatCalendarDate } from "@/lib/formatting"

export interface NextExpiringSummary {
  name: string
  vendorName: string
  expirationDate: string
}

export function renewalsEmptyTitle(windowDays: number): string {
  return `No upcoming renewals in the next ${windowDays} days`
}

export function renewalsEmptyDescription(next: NextExpiringSummary | null | undefined): string {
  if (next === undefined) return ""
  if (next === null) return "No contract in force has an expiration date."
  return `The next contract to expire is ${next.name} (${next.vendorName}) on ${formatCalendarDate(next.expirationDate)}.`
}

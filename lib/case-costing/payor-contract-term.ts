import type { Prisma } from "@/lib/generated/prisma/client"

export type PayorContractDate = Date | string | null | undefined

export interface PayorContractTerm {
  effectiveDate?: PayorContractDate
  expirationDate?: PayorContractDate
}

export interface PayorContractStatusInput extends PayorContractTerm {
  status: string
}

export const PAYOR_RATE_ELIGIBLE_STATUSES = ["active", "expired"] as const

export function isPayorRateEligibleStatus(status: string): boolean {
  return (PAYOR_RATE_ELIGIBLE_STATUSES as readonly string[]).includes(status)
}

export function payorDayKey(value: PayorContractDate): string | null {
  if (value === null || value === undefined || value === "") return null
  const d = value instanceof Date ? value : new Date(value)
  const ms = d.getTime()
  if (Number.isNaN(ms)) return null
  return d.toISOString().slice(0, 10)
}

export function utcDayStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  )
}

export function payorContractTermContains(
  term: PayorContractTerm,
  asOf: Date,
): boolean {
  const day = payorDayKey(asOf)
  if (day === null) return false
  const start = payorDayKey(term.effectiveDate)
  const end = payorDayKey(term.expirationDate)
  if (start !== null && day < start) return false
  if (end !== null && day > end) return false
  return true
}

export function effectivePayorContractStatus(
  c: PayorContractStatusInput,
  today: Date = new Date(),
): string {
  const day = payorDayKey(today)
  const start = payorDayKey(c.effectiveDate)
  const end = payorDayKey(c.expirationDate)
  if (day !== null && end !== null && end < day) return "expired"
  if (day !== null && start !== null && start > day) return "pending"
  return c.status
}

export function isPayorContractInForce(
  c: PayorContractStatusInput,
  today: Date = new Date(),
): boolean {
  return effectivePayorContractStatus(c, today) === "active"
}

export function payorContractEffectiveStatusWhere(
  status: string,
  today: Date = new Date(),
): Prisma.PayorContractWhereInput {
  const day = utcDayStart(today)
  const inTerm: Prisma.PayorContractWhereInput = {
    effectiveDate: { lte: day },
    expirationDate: { gte: day },
  }
  switch (status) {
    case "expired":
      return {
        OR: [
          { expirationDate: { lt: day } },
          { ...inTerm, status: "expired" },
        ],
      }
    case "pending":
      return {
        OR: [
          { effectiveDate: { gt: day }, expirationDate: { gte: day } },
          { ...inTerm, status: "pending" },
        ],
      }
    default:
      return { ...inTerm, status }
  }
}

export function payorContractInForceWhere(
  today: Date = new Date(),
): Prisma.PayorContractWhereInput {
  return payorContractEffectiveStatusWhere("active", today)
}

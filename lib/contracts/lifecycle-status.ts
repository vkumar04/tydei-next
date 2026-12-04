import type { Prisma } from "@/lib/generated/prisma/client"

export type StoredContractStatus =
  | "active"
  | "expiring"
  | "expired"
  | "draft"
  | "pending"

export type EffectiveContractStatus = StoredContractStatus

export type ContractLifecycleBucket = "active" | "expiring" | "expired" | "other"

export interface ContractLifecycleInput {
  status: string
  expirationDate: Date | string | null
  effectiveDate?: Date | string | null
}

export interface ContractLifecycleCounts {
  active: number
  expiring: number
  expired: number
  other: number
}

export const CONTRACT_EXPIRING_WINDOW_DAYS = 90

export const EXPIRING_SEVERITY_HIGH_DAYS = 14

export const EXPIRING_SEVERITY_MEDIUM_DAYS = 30

export type ExpirationSeverity = "high" | "medium" | "low"

export function classifyExpirationSeverity(daysRemaining: number): ExpirationSeverity {
  if (daysRemaining <= EXPIRING_SEVERITY_HIGH_DAYS) return "high"
  if (daysRemaining <= EXPIRING_SEVERITY_MEDIUM_DAYS) return "medium"
  return "low"
}

export const CONTRACTS_HERO_EXPIRING_WINDOW_DAYS = 30

export const COMPARE_EXPIRING_SOON_WINDOW_DAYS = 180

export const COMPARE_DAYS_RED_BELOW = 30

export const COMPARE_DAYS_AMBER_BELOW = 90

export function isWithinExpiringWindow(
  daysRemaining: number,
  windowDays: number = CONTRACT_EXPIRING_WINDOW_DAYS,
): boolean {
  return daysRemaining >= 0 && daysRemaining <= windowDays
}

export function isCompareExpiringSoon(daysRemaining: number): boolean {
  return daysRemaining > 0 && daysRemaining < COMPARE_EXPIRING_SOON_WINDOW_DAYS
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

function toMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime()
  return Number.isNaN(ms) ? null : ms
}

export function daysUntilExpiration(
  expirationDate: Date | string,
  referenceDate: Date = new Date(),
): number {
  const expMs = toMs(expirationDate)
  if (expMs === null) return Number.POSITIVE_INFINITY
  const days = Math.ceil((expMs - referenceDate.getTime()) / MS_PER_DAY)
  return days === 0 ? 0 : days
}

function daysLeft(
  c: ContractLifecycleInput,
  referenceDate: Date,
): number | null {
  if (toMs(c.expirationDate) === null) return null
  return daysUntilExpiration(c.expirationDate as Date | string, referenceDate)
}

function classifyLive(days: number | null): "active" | "expiring" | "expired" {
  if (days === null) return "active"
  if (days < 0) return "expired"
  if (days <= CONTRACT_EXPIRING_WINDOW_DAYS) return "expiring"
  return "active"
}

function inForceStatus(
  c: ContractLifecycleInput,
  referenceDate: Date,
): "active" | "expiring" | "expired" {
  const live = classifyLive(daysLeft(c, referenceDate))
  if (c.status === "expiring" && live === "active") return "expiring"
  return live
}

export function effectiveContractStatus(
  c: ContractLifecycleInput,
  referenceDate: Date = new Date(),
): EffectiveContractStatus {
  switch (c.status) {
    case "draft":
    case "pending":
    case "expired":
      return c.status
    case "active":
    case "expiring":
      return inForceStatus(c, referenceDate)
    default:
      return "pending"
  }
}

export function contractLifecycleBucket(
  c: ContractLifecycleInput,
  referenceDate: Date = new Date(),
): ContractLifecycleBucket {
  switch (c.status) {
    case "expired":
      return "expired"
    case "active":
    case "expiring":
      return inForceStatus(c, referenceDate)
    case "draft":
    case "pending": {
      const days = daysLeft(c, referenceDate)
      if (days !== null && days < 0) return "expired"
      const effMs = toMs(c.effectiveDate)
      if (effMs === null || effMs > referenceDate.getTime()) return "other"
      return classifyLive(days)
    }
    default:
      return "other"
  }
}

export function countContractLifecycle(
  contracts: readonly ContractLifecycleInput[],
  referenceDate: Date = new Date(),
): ContractLifecycleCounts {
  const counts: ContractLifecycleCounts = {
    active: 0,
    expiring: 0,
    expired: 0,
    other: 0,
  }
  for (const c of contracts) counts[contractLifecycleBucket(c, referenceDate)] += 1
  return counts
}

export interface ContractLifecycleBoundaries {
  expiredOnOrBefore: Date
  windowEnd: Date
}

export function contractLifecycleBoundaries(
  referenceDate: Date = new Date(),
): ContractLifecycleBoundaries {
  return {
    expiredOnOrBefore: new Date(referenceDate.getTime() - MS_PER_DAY),
    windowEnd: new Date(
      referenceDate.getTime() + CONTRACT_EXPIRING_WINDOW_DAYS * MS_PER_DAY,
    ),
  }
}

export function effectiveStatusWhere(
  status: EffectiveContractStatus,
  referenceDate: Date = new Date(),
): Prisma.ContractWhereInput {
  const { expiredOnOrBefore, windowEnd } = contractLifecycleBoundaries(referenceDate)
  switch (status) {
    case "draft":
    case "pending":
      return { status }
    case "expired":
      return {
        OR: [
          { status: "expired" },
          {
            status: { in: ["active", "expiring"] },
            expirationDate: { lte: expiredOnOrBefore },
          },
        ],
      }
    case "expiring":
      return {
        expirationDate: { gt: expiredOnOrBefore },
        OR: [
          { status: "expiring" },
          { status: "active", expirationDate: { lte: windowEnd } },
        ],
      }
    case "active":
      return { status: "active", expirationDate: { gt: windowEnd } }
  }
}

const STORED_CONTRACT_STATUSES: ReadonlySet<string> = new Set<StoredContractStatus>([
  "active",
  "expiring",
  "expired",
  "draft",
  "pending",
])

export function displayContractStatus(
  c: ContractLifecycleInput,
  referenceDate: Date = new Date(),
): string {
  return STORED_CONTRACT_STATUSES.has(c.status)
    ? effectiveContractStatus(c, referenceDate)
    : c.status
}

export function isExpiringWithin(
  c: ContractLifecycleInput,
  windowDays: number,
  referenceDate: Date = new Date(),
): boolean {
  if (contractLifecycleBucket(c, referenceDate) !== "expiring") return false
  const days = daysLeft(c, referenceDate)
  return days !== null && days >= 0 && days <= windowDays
}

export function inForceContractWhere(
  referenceDate: Date = new Date(),
): Prisma.ContractWhereInput {
  return {
    status: { in: ["active", "expiring"] },
    expirationDate: { gt: new Date(referenceDate.getTime() - MS_PER_DAY) },
  }
}

export function isContractInForce(
  c: ContractLifecycleInput,
  referenceDate: Date = new Date(),
): boolean {
  const status = effectiveContractStatus(c, referenceDate)
  return status === "active" || status === "expiring"
}

export const ENGINE_ELIGIBLE_STATUSES = ["active", "expiring", "expired"] as const

export type EngineEligibleStatus = (typeof ENGINE_ELIGIBLE_STATUSES)[number]

const ENGINE_ELIGIBLE_STATUS_SET: ReadonlySet<string> = new Set(ENGINE_ELIGIBLE_STATUSES)

export function engineEligibleContractWhere(): Prisma.ContractWhereInput {
  return { status: { in: [...ENGINE_ELIGIBLE_STATUSES] } }
}

export function isEngineEligibleStatus(status: string): status is EngineEligibleStatus {
  return ENGINE_ELIGIBLE_STATUS_SET.has(status)
}

export const COG_MATCH_STATUSES = ["active", "expiring"] as const

const COG_MATCH_STATUS_SET: ReadonlySet<string> = new Set(COG_MATCH_STATUSES)

export function cogMatchContractWhere(asOf: Date = new Date()): Prisma.ContractWhereInput {
  return {
    OR: [
      { status: { in: [...COG_MATCH_STATUSES] } },
      { status: "expired", expirationDate: { lt: asOf } },
    ],
  }
}

export function isCogMatchContract(
  c: { status: string; expirationDate: Date | null },
  asOf: Date = new Date(),
): boolean {
  if (COG_MATCH_STATUS_SET.has(c.status)) return true
  return (
    c.status === "expired" &&
    c.expirationDate !== null &&
    c.expirationDate.getTime() < asOf.getTime()
  )
}

export function engineEligibleContractOnDateWhere(date: Date): Prisma.ContractWhereInput {
  return {
    ...engineEligibleContractWhere(),
    effectiveDate: { lte: date },
    expirationDate: { gte: date },
  }
}

export function storedStatusForExpiration(
  expirationDate: Date,
  referenceDate: Date = new Date(),
): "active" | "expiring" | "expired" {
  return classifyLive(daysUntilExpiration(expirationDate, referenceDate))
}

export function statusAfterExpirationChange(input: {
  storedStatus: string
  requestedStatus: string | undefined
  previousExpiration: Date
  nextExpiration: Date | undefined
  referenceDate?: Date
}): "active" | "expiring" | "expired" | undefined {
  const { storedStatus, requestedStatus, previousExpiration, nextExpiration } = input
  if (!nextExpiration || nextExpiration.getTime() === previousExpiration.getTime()) return undefined
  if (requestedStatus !== undefined && requestedStatus !== storedStatus) return undefined
  if (storedStatus !== "expiring" && storedStatus !== "expired") return undefined
  return storedStatusForExpiration(nextExpiration, input.referenceDate)
}

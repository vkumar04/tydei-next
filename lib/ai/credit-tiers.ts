import type { CreditTierId } from "@/lib/generated/prisma/enums"

export const CREDIT_TIER_LIMITS: Record<CreditTierId, number> = {
  starter: 500,
  professional: 2000,
  enterprise: 5000,
  unlimited: 999999,
}

export const DEFAULT_CREDIT_TIER: CreditTierId = "enterprise"

export function creditTierLimit(tierId: CreditTierId): number {
  return CREDIT_TIER_LIMITS[tierId]
}

export function creditGrant(
  tierId: CreditTierId = DEFAULT_CREDIT_TIER,
): { tierId: CreditTierId; monthlyCredits: number } {
  return { tierId, monthlyCredits: creditTierLimit(tierId) }
}

export function isOverTierLimit(row: { tierId: CreditTierId; monthlyCredits: number }): boolean {
  return row.monthlyCredits > creditTierLimit(row.tierId)
}

const CREDIT_PLAN_LABELS: Record<string, string> = {
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
  unlimited: "Unlimited",
}

export function creditPlanLabel(tierId: string): string {
  return CREDIT_PLAN_LABELS[tierId] ?? tierId
}

export function isUnlimitedCreditAllowance(row: {
  tierId: string
  monthlyCredits: number
}): boolean {
  return row.tierId === "unlimited" || row.monthlyCredits >= CREDIT_TIER_LIMITS.unlimited
}

export function monthlyCreditAllowanceLabel(row: {
  tierId: string
  monthlyCredits: number
}): string {
  return isUnlimitedCreditAllowance(row)
    ? "Unlimited/mo"
    : `${row.monthlyCredits.toLocaleString("en-US")}/mo`
}

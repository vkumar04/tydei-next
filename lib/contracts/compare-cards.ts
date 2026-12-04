import {
  COMPARE_DAYS_AMBER_BELOW,
  COMPARE_DAYS_RED_BELOW,
  isCompareExpiringSoon,
} from "@/lib/contracts/lifecycle-status"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"

export interface ContractForCompare {
  id: string
  name: string
  vendor: { id: string; name: string }
  contractType: string
  status: string
  effectiveDate: Date
  expirationDate: Date
  totalValue: number
  facilities: Array<{ id: string; name: string }>
  terms: Array<{
    id: string
    termName: string
    termType: string
    tiers: Array<{
      tierNumber: number
      tierName?: string | null
      spendMin: number
      spendMax: number | null
      rebateValue: number
    }>
  }>
  pricingItems: Array<{
    vendorItemNo: string
    description: string | null
    category: string | null
    unitPrice: number
  }>
  metrics?: {
    spend: number
    rebate: number
    rebateCollected: number
    rebateOutstanding: number
  }
  score?: number | null
}

const MS_PER_DAY = 24 * 60 * 60 * 1000
const DAYS_PER_MONTH = 30

function formatCurrency(value: number): string {
  return `$${Math.round(value).toLocaleString("en-US")}`
}

function formatDate(date: Date): string {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, "0")
  const d = String(date.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function safeDivide(numerator: number, denominator: number): number {
  if (!denominator || denominator <= 0) return 0
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return 0
  return numerator / denominator
}

export interface OverviewCard {
  rows: Array<{ label: string; value: string }>
}

export function buildOverviewCard(contract: ContractForCompare): OverviewCard {
  const rebatesEarned = contract.metrics?.rebate ?? 0
  const scoreLabel =
    contract.score === null || contract.score === undefined
      ? "—"
      : `${Math.round(contract.score)}`

  return {
    rows: [
      { label: "Vendor", value: contract.vendor.name },
      { label: "Type", value: contract.contractType },
      { label: "Status", value: contract.status },
      { label: "Effective", value: formatDate(contract.effectiveDate) },
      { label: "Expiration", value: formatDate(contract.expirationDate) },
      { label: "Total Value", value: formatCurrency(contract.totalValue) },
      { label: "Rebates Earned", value: formatCurrency(rebatesEarned) },
      { label: "Score", value: scoreLabel },
      { label: "Facility Count", value: `${contract.facilities.length}` },
    ],
  }
}

export interface RebateTermsCard {
  terms: Array<{
    termName: string
    termType: string
    tiers: Array<{
      label: string
      rateLabel: string
      thresholdDollar: string
    }>
  }>
  isEmpty: boolean
}

function tierLabel(tier: ContractForCompare["terms"][number]["tiers"][number]): string {
  const trimmed = tier.tierName?.trim()
  if (trimmed) return trimmed
  return `Tier ${tier.tierNumber}`
}

function tierThresholdDollar(
  tier: ContractForCompare["terms"][number]["tiers"][number],
): string {
  if (tier.spendMax !== null && tier.spendMax !== undefined) {
    return `${formatCurrency(tier.spendMin)}–${formatCurrency(tier.spendMax)}`
  }
  return `${formatCurrency(tier.spendMin)}+`
}

function tierRateLabel(
  tier: ContractForCompare["terms"][number]["tiers"][number],
  termType: string,
): string {
  const isPercent = termType.toLowerCase().includes("percent")
  const rate = isPercent
    ? `${toDisplayRebateValue("percent_of_spend", tier.rebateValue).toFixed(1)}%`
    : formatCurrency(tier.rebateValue)
  const threshold = `${formatCurrency(tier.spendMin)}`
  return `${rate} on spend ≥ ${threshold}`
}

export function buildRebateTermsCard(
  contract: ContractForCompare,
): RebateTermsCard {
  if (contract.terms.length === 0) {
    return { terms: [], isEmpty: true }
  }
  const terms = contract.terms.map((term) => ({
    termName: term.termName,
    termType: term.termType,
    tiers: term.tiers
      .slice()
      .sort((a, b) => a.tierNumber - b.tierNumber)
      .map((tier) => ({
        label: tierLabel(tier),
        rateLabel: tierRateLabel(tier, term.termType),
        thresholdDollar: tierThresholdDollar(tier),
      })),
  }))
  return { terms, isEmpty: false }
}

export interface FinancialPerformanceCard {
  totalSpend: number
  rebatesEarned: number
  rebatesCollected: number
  outstanding: number
  effectiveRebateRate: number
  color: "green" | "amber" | "red"
}

function rateColor(ratePct: number): "green" | "amber" | "red" {
  if (ratePct >= 3) return "green"
  if (ratePct >= 1.5) return "amber"
  return "red"
}

export function buildFinancialCard(
  contract: ContractForCompare,
): FinancialPerformanceCard {
  const totalSpend = contract.metrics?.spend ?? 0
  const rebatesEarned = contract.metrics?.rebate ?? 0
  const rebatesCollected = contract.metrics?.rebateCollected ?? 0
  const outstanding = contract.metrics?.rebateOutstanding ?? 0
  const effectiveRebateRate = safeDivide(rebatesEarned, totalSpend) * 100

  return {
    totalSpend,
    rebatesEarned,
    rebatesCollected,
    outstanding,
    effectiveRebateRate,
    color: rateColor(effectiveRebateRate),
  }
}

export interface PricingItemsCard {
  itemCount: number
  categoriesCount: number
  avgUnitPrice: number
  topCategories: string[]
  remainingCount: number
}

export function buildPricingItemsCard(
  contract: ContractForCompare,
): PricingItemsCard {
  const items = contract.pricingItems
  const itemCount = items.length

  const counts = new Map<string, number>()
  for (const item of items) {
    const key = item.category?.trim() || "Uncategorized"
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const categoriesCount = counts.size

  const sorted = [...counts.entries()].sort((a, b) => {
    if (b[1] !== a[1]) return b[1] - a[1]
    return a[0].localeCompare(b[0])
  })
  const topCategories = sorted.slice(0, 3).map(([name]) => name)
  const remainingCount = Math.max(0, categoriesCount - topCategories.length)

  const priceSum = items.reduce((sum, item) => sum + (item.unitPrice ?? 0), 0)
  const avgUnitPrice = itemCount > 0 ? priceSum / itemCount : 0

  return {
    itemCount,
    categoriesCount,
    avgUnitPrice,
    topCategories,
    remainingCount,
  }
}

export interface ContractTermsCard {
  durationMonths: number
  daysRemaining: number
  daysRemainingColor: "green" | "amber" | "red"
  autoRenewal: boolean
  scope: "facility" | "multi_facility" | "group"
  expiringSoon: boolean
}

function daysRemainingColor(days: number): "green" | "amber" | "red" {
  if (days < 0) return "red"
  if (days < COMPARE_DAYS_RED_BELOW) return "red"
  if (days < COMPARE_DAYS_AMBER_BELOW) return "amber"
  return "green"
}

function facilityScope(count: number): ContractTermsCard["scope"] {
  if (count <= 1) return "facility"
  if (count <= 5) return "multi_facility"
  return "group"
}

export function buildContractTermsCard(
  contract: ContractForCompare,
  options?: { referenceDate?: Date },
): ContractTermsCard {
  const reference = options?.referenceDate ?? new Date()

  const durationMs =
    contract.expirationDate.getTime() - contract.effectiveDate.getTime()
  const durationMonths = Math.max(
    0,
    Math.round(durationMs / MS_PER_DAY / DAYS_PER_MONTH),
  )

  const remainingMs = contract.expirationDate.getTime() - reference.getTime()
  const daysRemaining = Math.round(remainingMs / MS_PER_DAY)

  const expiringSoon = isCompareExpiringSoon(daysRemaining)
  const scope = facilityScope(contract.facilities.length)

  return {
    durationMonths,
    daysRemaining,
    daysRemainingColor: daysRemainingColor(daysRemaining),
    autoRenewal: false,
    scope,
    expiringSoon,
  }
}

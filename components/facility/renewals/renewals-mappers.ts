import { classifyRenewalStatus } from "@/lib/renewals/engine"
import type { PerformanceHistoryRow } from "@/lib/renewals/performance-history"
import type { RenewalContractInput } from "@/lib/renewals/summary-stats"
import type { ExpiringContract } from "@/lib/actions/renewals"
import type { RenewalRow } from "./renewals-list"
import type { RenewalDetail } from "./renewal-detail-tabs"

export function deriveCommitmentMet(c: ExpiringContract): number | null {
  const commit = c.marketShareCommitment ?? null
  const current = c.currentMarketShare ?? null
  if (commit !== null && commit > 0 && current !== null) {
    return Math.round((current / commit) * 100)
  }
  return null
}

export function toRow(c: ExpiringContract): RenewalRow {
  return {
    id: c.id,
    name: c.name,
    contractNumber: c.contractNumber,
    vendorName: c.vendorName,
    expirationDate: c.expirationDate,
    daysUntilExpiry: c.daysUntilExpiry,
    status: classifyRenewalStatus(c.daysUntilExpiry),
    commitmentMet: deriveCommitmentMet(c),
  }
}

export function mapDetail(
  row: ExpiringContract,
  performanceHistory: PerformanceHistoryRow[] = [],
): RenewalDetail {
  const commit = row.marketShareCommitment ?? null
  const current = row.currentMarketShare ?? null
  const commitmentProgressPercent =
    commit !== null && commit > 0 && current !== null
      ? (current / commit) * 100
      : null

  const tier =
    row.tier ??
    (row.tierAchieved != null
      ? { current: row.tierAchieved, total: null }
      : null)

  const totalSpend = Number(row.currentSpend ?? row.totalSpend ?? 0)
  const rebatesEarned = Number(row.rebatesEarned ?? row.totalRebate ?? 0)

  return {
    id: row.id,
    name: row.name,
    contractNumber: row.contractNumber,
    vendorName: row.vendorName,
    expirationDate: row.expirationDate,
    daysUntilExpiry: row.daysUntilExpiry,
    totalSpend,
    rebatesEarned,
    commitmentProgressPercent,
    commitmentMet:
      commitmentProgressPercent === null
        ? deriveCommitmentMet(row)
        : Math.round(commitmentProgressPercent),
    currentTier: tier?.current ?? null,
    maxTier: tier?.total ?? null,
    tier,
    currentMarketShare: current,
    marketShareCommitment: commit,
    performanceHistory,
  }
}

export function toDetail(
  c: ExpiringContract,
  performanceHistory: PerformanceHistoryRow[] = [],
): RenewalDetail {
  return mapDetail(c, performanceHistory)
}

export function toSummaryInput(c: ExpiringContract): RenewalContractInput {
  return {
    id: c.id,
    daysUntilExpiration: c.daysUntilExpiry,
    totalSpend: c.currentSpend ?? c.totalSpend,
    rebatesEarned: c.rebatesEarned ?? c.totalRebate,
    commitmentMet: deriveCommitmentMet(c),
    status: c.status,
  }
}

import { formatCurrency } from "@/lib/formatting"
import { tierReachFromDays } from "@/lib/contracts/tier-reach"

export type RebateAlertKind =
  | "approaching_next_tier"
  | "at_tier_threshold"
  | "missed_tier_opportunity"
  | "tier_achieved"

export interface ContractForAlert {
  id: string
  name: string
  vendorName: string
  currentSpend: number
  currentTierName: string | null
  nextTierName: string | null
  nextTierThreshold: number | null
  additionalRebateIfReached: number | null
  daysElapsedInPeriod: number
  daysUntilPeriodEnd: number
  daysRemainingInData?: number
  daysSinceData: number | null
}

export interface RebateAlert {
  kind: RebateAlertKind
  contractId: string
  contractName: string
  title: string
  message: string
  severity: "low" | "medium" | "high"
  valueReference: number | null
}

const SEVERITY_RANK: Record<RebateAlert["severity"], number> = {
  high: 3,
  medium: 2,
  low: 1,
}

export function generateRebateAlerts(
  contracts: ContractForAlert[],
): RebateAlert[] {
  const alerts: RebateAlert[] = []

  for (const contract of contracts) {
    if (
      contract.nextTierThreshold === null ||
      contract.nextTierName === null
    ) {
      continue
    }

    const spendToGo = contract.nextTierThreshold - contract.currentSpend
    if (spendToGo <= 0) continue

    const pctToGo = (spendToGo / contract.nextTierThreshold) * 100
    const reach = tierReachFromDays({
      spent: contract.currentSpend,
      spendGap: spendToGo,
      daysElapsed: contract.daysElapsedInPeriod,
      daysRemaining: contract.daysRemainingInData ?? contract.daysUntilPeriodEnd,
      daysSinceData: contract.daysSinceData,
    })

    const additionalRebate = contract.additionalRebateIfReached ?? 0

    const isAtThreshold = pctToGo <= 5 && reach.monthsToReach <= 3
    if (isAtThreshold) {
      alerts.push({
        kind: "at_tier_threshold",
        contractId: contract.id,
        contractName: contract.name,
        title: `${contract.name} is at the ${contract.nextTierName} threshold`,
        message: `Spend ${formatCurrency(spendToGo)} more to earn ${formatCurrency(additionalRebate)} additional rebate`,
        severity: "high",
        valueReference: additionalRebate,
      })
    } else if (pctToGo <= 20) {
      alerts.push({
        kind: "approaching_next_tier",
        contractId: contract.id,
        contractName: contract.name,
        title: `${contract.name} approaching ${contract.nextTierName} tier`,
        message: `Spend ${formatCurrency(spendToGo)} more to earn ${formatCurrency(additionalRebate)} additional rebate`,
        severity: "medium",
        valueReference: additionalRebate,
      })
    }

    const periodEndingSoon =
      contract.daysUntilPeriodEnd <= 90 && contract.daysUntilPeriodEnd >= 0
    if (periodEndingSoon && reach.judgeable && !reach.reachable) {
      alerts.push({
        kind: "missed_tier_opportunity",
        contractId: contract.id,
        contractName: contract.name,
        title: `${contract.name} won't reach ${contract.nextTierName} before the period ends`,
        message: `Leaving ${formatCurrency(additionalRebate)} rebate on the table this period — consider a bulk order`,
        severity: "high",
        valueReference: additionalRebate,
      })
    }
  }

  alerts.sort((a, b) => {
    const severityDelta = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]
    if (severityDelta !== 0) return severityDelta
    return a.contractName.localeCompare(b.contractName)
  })

  return alerts
}

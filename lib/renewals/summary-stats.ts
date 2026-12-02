export interface RenewalContractInput {
  id: string
  daysUntilExpiration: number
  totalSpend: number
  rebatesEarned: number
  commitmentMet: number | null
  status: string
}

export interface RenewalSummary {
  totalContracts: number
  criticalCount: number
  warningCount: number
  upcomingCount: number
  okCount: number
  atRisk: number
  strongPerformers: number
  noCommitmentData: number
  totalAtRiskSpend: number
  totalAtRiskRebates: number
}

export function computeRenewalSummary(
  contracts: RenewalContractInput[],
): RenewalSummary {
  const summary: RenewalSummary = {
    totalContracts: 0,
    criticalCount: 0,
    warningCount: 0,
    upcomingCount: 0,
    okCount: 0,
    atRisk: 0,
    strongPerformers: 0,
    noCommitmentData: 0,
    totalAtRiskSpend: 0,
    totalAtRiskRebates: 0,
  }

  if (!Array.isArray(contracts) || contracts.length === 0) {
    return summary
  }

  for (const c of contracts) {
    summary.totalContracts += 1

    const days = c.daysUntilExpiration
    if (days <= 30) {
      summary.criticalCount += 1
    } else if (days <= 90) {
      summary.warningCount += 1
    } else if (days <= 180) {
      summary.upcomingCount += 1
    } else {
      summary.okCount += 1
    }

    if (c.commitmentMet === null) {
      summary.noCommitmentData += 1
    } else {
      if (c.commitmentMet < 80) {
        summary.atRisk += 1
        summary.totalAtRiskSpend += c.totalSpend
        summary.totalAtRiskRebates += c.rebatesEarned
      }
      if (c.commitmentMet >= 100) {
        summary.strongPerformers += 1
      }
    }
  }

  return summary
}

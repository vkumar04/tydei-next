export interface SpendConcentration {
  hhi: number
  level: "low" | "moderate" | "high"
  topVendorSharePct: number
  top3SharePct: number
}

export function spendConcentration(
  vendorSpends: Array<{ vendorId: string; spend: number }>,
): SpendConcentration {
  const total = vendorSpends.reduce((s, v) => s + v.spend, 0)
  if (total <= 0) {
    return { hhi: 0, level: "low", topVendorSharePct: 0, top3SharePct: 0 }
  }
  const shares = vendorSpends
    .map((v) => (v.spend / total) * 100)
    .sort((a, b) => b - a)
  const hhi = shares.reduce((s, v) => s + v * v, 0)
  const level: SpendConcentration["level"] =
    hhi < 1500 ? "low" : hhi < 2500 ? "moderate" : "high"
  return {
    hhi,
    level,
    topVendorSharePct: shares[0] ?? 0,
    top3SharePct: shares.slice(0, 3).reduce((s, v) => s + v, 0),
  }
}

export interface RenewalRiskInput {
  daysRemaining: number
  compliancePct: number
  avgPriceVariancePct: number
  avgResponseTimeHours: number
  rebateUtilizationPct: number
  openIssues: number
}

export interface RenewalRisk {
  riskScore: number
  riskLevel: "low" | "medium" | "high"
}

export function renewalRisk(input: RenewalRiskInput): RenewalRisk {
  const weights = {
    daysToExpiration: 0.2,
    compliance: 0.25,
    priceVariance: 0.2,
    responsiveness: 0.15,
    rebateUtilization: 0.1,
    issues: 0.1,
  }
  const scores = {
    daysToExpiration:
      input.daysRemaining < 30
        ? 100
        : input.daysRemaining < 60
          ? 75
          : input.daysRemaining < 90
            ? 50
            : 25,
    compliance: 100 - input.compliancePct,
    priceVariance: Math.min(Math.abs(input.avgPriceVariancePct) * 10, 100),
    responsiveness: Math.min((input.avgResponseTimeHours / 24) * 100, 100),
    rebateUtilization: 100 - input.rebateUtilizationPct,
    issues: Math.min(input.openIssues * 10, 100),
  }
  const riskScore =
    scores.daysToExpiration * weights.daysToExpiration +
    scores.compliance * weights.compliance +
    scores.priceVariance * weights.priceVariance +
    scores.responsiveness * weights.responsiveness +
    scores.rebateUtilization * weights.rebateUtilization +
    scores.issues * weights.issues
  const riskLevel: RenewalRisk["riskLevel"] =
    riskScore < 30 ? "low" : riskScore < 60 ? "medium" : "high"
  return { riskScore, riskLevel }
}

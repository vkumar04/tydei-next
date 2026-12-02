export interface ClauseFindingForRisk {
  category: string
  found: boolean
  riskLevel: "low" | "medium" | "high"
  favorability: "facility" | "neutral" | "vendor"
  findingId?: string | null
}

export interface AdjustedNPV {
  baseNPV: number
  adjustments: Array<{
    clauseCategory: string
    adjustmentPercent: number
    reason: string
    linkToFinding: string | null
  }>
  totalAdjustmentPercent: number
  riskAdjustedNPV: number
}

export function adjustNPVForClauseRisk(
  baseNPV: number,
  findings: ClauseFindingForRisk[],
): AdjustedNPV {
  const adjustments: AdjustedNPV["adjustments"] = []

  const find = (category: string): ClauseFindingForRisk | undefined =>
    findings.find((f) => f.category === category)

  const exclusivity = find("exclusivity")
  if (exclusivity?.found && exclusivity.riskLevel === "high") {
    adjustments.push({
      clauseCategory: "exclusivity",
      adjustmentPercent: -5,
      reason: "High-risk exclusivity clause limits future vendor flexibility",
      linkToFinding: exclusivity.findingId ?? null,
    })
  }

  const minimum = find("minimum_commitment")
  if (minimum?.found && minimum.favorability === "vendor") {
    adjustments.push({
      clauseCategory: "minimum_commitment",
      adjustmentPercent: -3,
      reason: "Minimum commitment above 80% of expected spend is hard to exit",
      linkToFinding: minimum.findingId ?? null,
    })
  }

  const termForConvenience = find("termination_for_convenience")
  if (!termForConvenience?.found) {
    adjustments.push({
      clauseCategory: "termination_for_convenience",
      adjustmentPercent: -2,
      reason: "Missing termination-for-convenience clause — no easy exit if terms degrade",
      linkToFinding: null,
    })
  }

  const autoRenewal = find("auto_renewal")
  if (autoRenewal?.found && autoRenewal.favorability === "vendor") {
    adjustments.push({
      clauseCategory: "auto_renewal",
      adjustmentPercent: -2,
      reason: "Auto-renewal without opt-out window locks the facility in",
      linkToFinding: autoRenewal.findingId ?? null,
    })
  }

  const priceProtection = find("price_protection")
  if (priceProtection?.found && priceProtection.favorability === "facility") {
    adjustments.push({
      clauseCategory: "price_protection",
      adjustmentPercent: 2,
      reason: "Price protection with cap de-risks inflation through contract term",
      linkToFinding: priceProtection.findingId ?? null,
    })
  }

  const totalAdjustmentPercent = adjustments.reduce(
    (sum, a) => sum + a.adjustmentPercent,
    0,
  )

  const riskAdjustedNPV = baseNPV * (1 + totalAdjustmentPercent / 100)

  return {
    baseNPV,
    adjustments,
    totalAdjustmentPercent,
    riskAdjustedNPV,
  }
}

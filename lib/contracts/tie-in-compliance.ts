export interface TieInBundleMember {
  minimumSpend: number
  currentSpend: number
}

export interface TieInBundleRebate {
  baseRate: number
  bonusRate?: number
  acceleratorMultiplier?: number
}

export interface TieInAllOrNothingResult {
  compliant: boolean
  totalSpend: number
  applicableRate: number
  rebateEarned: number
  bonusLevel: "none" | "base" | "bonus" | "accelerator"
  shortfalls: Array<{ index: number; shortfall: number }>
}

export interface TieInProportionalMember extends TieInBundleMember {
  weight: number
}

export interface TieInProportionalResult {
  overallCompliance: number
  totalSpend: number
  effectiveRate: number
  rebateEarned: number
  lostRebate: number
}

export interface CrossVendorCommitment {
  vendorId: string
  vendorName: string
  minimumSpend: number
  rebateContribution: number
  currentSpend: number
}

export interface CrossVendorFacilityBonus {
  rate: number
  requirement: "all_compliant" | "none"
}

export interface CrossVendorResult {
  perVendor: Array<{
    vendorId: string
    vendorName: string
    spend: number
    rebate: number
    compliant: boolean
    shortfall: number
  }>
  vendorRebateTotal: number
  facilityBonus: number
  totalRebate: number
  allCompliant: boolean
  totalSpend: number
}

export interface TieInScenario {
  name: string
  spends: number[]
}

export interface TieInScenarioResult {
  scenarioName: string
  totalSpend: number
  rebateEarned: number
  rebatePct: number
  compliant: boolean
  roiPct: number
}

export const BUNDLE_SPEND_EPSILON = 0.005

export function meetsBundleMinimum(currentSpend: number, minimumSpend: number): boolean {
  return currentSpend >= minimumSpend - BUNDLE_SPEND_EPSILON
}

export function computeTieInAllOrNothing(
  members: TieInBundleMember[],
  bundle: TieInBundleRebate,
): TieInAllOrNothingResult {
  const totalSpend = members.reduce((s, m) => s + m.currentSpend, 0)
  const shortfalls = members
    .map((m, i) => ({ index: i, shortfall: m.minimumSpend - m.currentSpend }))
    .filter((s) => s.shortfall > BUNDLE_SPEND_EPSILON)
  if (shortfalls.length > 0) {
    return {
      compliant: false,
      totalSpend,
      applicableRate: 0,
      rebateEarned: 0,
      bonusLevel: "none",
      shortfalls,
    }
  }
  const allOver20 = members.every(
    (m) => m.currentSpend >= m.minimumSpend * 1.2,
  )
  const allOver50 = members.every(
    (m) => m.currentSpend >= m.minimumSpend * 1.5,
  )
  let rate = bundle.baseRate
  let level: TieInAllOrNothingResult["bonusLevel"] = "base"
  if (
    allOver50 &&
    bundle.bonusRate != null &&
    bundle.acceleratorMultiplier != null
  ) {
    rate = (bundle.baseRate + bundle.bonusRate) * bundle.acceleratorMultiplier
    level = "accelerator"
  } else if (allOver20 && bundle.bonusRate != null) {
    rate = bundle.baseRate + bundle.bonusRate
    level = "bonus"
  }
  return {
    compliant: true,
    totalSpend,
    applicableRate: rate,
    rebateEarned: totalSpend * (rate / 100),
    bonusLevel: level,
    shortfalls: [],
  }
}

export function computeTieInProportional(
  members: TieInProportionalMember[],
  baseRate: number,
): TieInProportionalResult {
  const overallCompliance = members.reduce(
    (sum, m) =>
      sum +
      Math.min(
        1,
        m.minimumSpend > 0
          ? meetsBundleMinimum(m.currentSpend, m.minimumSpend)
            ? 1
            : m.currentSpend / m.minimumSpend
          : 0,
      ) *
        m.weight,
    0,
  )
  const totalSpend = members.reduce((s, m) => s + m.currentSpend, 0)
  const effectiveRate = baseRate * overallCompliance
  const rebateEarned = totalSpend * (effectiveRate / 100)
  const potentialRebate = totalSpend * (baseRate / 100)
  return {
    overallCompliance,
    totalSpend,
    effectiveRate,
    rebateEarned,
    lostRebate: potentialRebate - rebateEarned,
  }
}

export function computeCrossVendorTieIn(
  vendors: CrossVendorCommitment[],
  facilityBonus: CrossVendorFacilityBonus,
): CrossVendorResult {
  const perVendor = vendors.map((v) => {
    const compliant = meetsBundleMinimum(v.currentSpend, v.minimumSpend)
    return {
      vendorId: v.vendorId,
      vendorName: v.vendorName,
      spend: v.currentSpend,
      rebate: compliant ? v.currentSpend * (v.rebateContribution / 100) : 0,
      compliant,
      shortfall: compliant ? 0 : v.minimumSpend - v.currentSpend,
    }
  })
  const vendorRebateTotal = perVendor.reduce((s, r) => s + r.rebate, 0)
  const totalSpend = vendors.reduce((s, v) => s + v.currentSpend, 0)
  const allCompliant = perVendor.every((r) => r.compliant)
  const bonus =
    allCompliant && facilityBonus.requirement === "all_compliant"
      ? totalSpend * (facilityBonus.rate / 100)
      : 0
  return {
    perVendor,
    vendorRebateTotal,
    facilityBonus: bonus,
    totalRebate: vendorRebateTotal + bonus,
    allCompliant,
    totalSpend,
  }
}

export function runTieInImpactAnalysis(
  members: { minimumSpend: number }[],
  bundle: TieInBundleRebate,
  scenarios: TieInScenario[],
): TieInScenarioResult[] {
  return scenarios.map((scen) => {
    const withSpend = members.map((m, i) => ({
      minimumSpend: m.minimumSpend,
      currentSpend: scen.spends[i] ?? 0,
    }))
    const result = computeTieInAllOrNothing(withSpend, bundle)
    const totalSpend = scen.spends.reduce((a, b) => a + b, 0)
    return {
      scenarioName: scen.name,
      totalSpend,
      rebateEarned: result.rebateEarned,
      rebatePct: result.compliant ? result.applicableRate : 0,
      compliant: result.compliant,
      roiPct: totalSpend > 0 ? (result.rebateEarned / totalSpend) * 100 : 0,
    }
  })
}

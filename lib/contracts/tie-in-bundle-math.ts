export interface TieInMember {
  minimumSpend: number
  currentSpend: number
}

export interface TieInBundleRebate {
  baseRate: number
  bonusRate?: number
  acceleratorMultiplier?: number
}

export interface TieInResult {
  compliant: boolean
  totalSpend: number
  applicableRate: number
  rebateEarned: number
  bonusLevel: "none" | "base" | "bonus" | "accelerator"
}

export function tieInAllOrNothing(
  members: TieInMember[],
  bundle: TieInBundleRebate,
): TieInResult {
  const totalSpend = members.reduce((s, m) => s + m.currentSpend, 0)
  const allMet = members.every((m) => m.currentSpend >= m.minimumSpend)
  if (!allMet) {
    return {
      compliant: false,
      totalSpend,
      applicableRate: 0,
      rebateEarned: 0,
      bonusLevel: "none",
    }
  }
  const over20 = members.every((m) => m.currentSpend >= m.minimumSpend * 1.2)
  const over50 = members.every((m) => m.currentSpend >= m.minimumSpend * 1.5)
  let rate = bundle.baseRate
  let level: TieInResult["bonusLevel"] = "base"
  if (over50 && bundle.bonusRate != null && bundle.acceleratorMultiplier != null) {
    rate = (bundle.baseRate + bundle.bonusRate) * bundle.acceleratorMultiplier
    level = "accelerator"
  } else if (over20 && bundle.bonusRate != null) {
    rate = bundle.baseRate + bundle.bonusRate
    level = "bonus"
  }
  return {
    compliant: true,
    totalSpend,
    applicableRate: rate,
    rebateEarned: totalSpend * (rate / 100),
    bonusLevel: level,
  }
}

export interface TieInProportionalMember extends TieInMember {
  weight: number
}

export interface TieInProportionalResult {
  overallCompliance: number
  totalSpend: number
  effectiveRate: number
  rebateEarned: number
}

export function tieInProportional(
  members: TieInProportionalMember[],
  baseRate: number,
): TieInProportionalResult {
  const overall = members.reduce(
    (sum, m) =>
      sum +
      Math.min(1, m.minimumSpend > 0 ? m.currentSpend / m.minimumSpend : 0) *
        m.weight,
    0,
  )
  const totalSpend = members.reduce((s, m) => s + m.currentSpend, 0)
  const effectiveRate = baseRate * overall
  return {
    overallCompliance: overall,
    totalSpend,
    effectiveRate,
    rebateEarned: totalSpend * (effectiveRate / 100),
  }
}

export interface CrossVendorCommitment {
  vendorId: string
  vendorName: string
  minimumSpend: number
  rebateContribution: number
  currentSpend: number
}

export interface FacilityBonus {
  rate: number
  requirement: "all_compliant" | "none"
}

export interface CrossVendorMemberResult {
  vendor: string
  spend: number
  rebate: number
  compliant: boolean
  shortfall: number
}

export interface CrossVendorResult {
  vendorRebates: CrossVendorMemberResult[]
  vendorRebateTotal: number
  facilityBonus: number
  totalRebate: number
  allCompliant: boolean
  totalSpend: number
}

export function crossVendorTieIn(
  vendors: CrossVendorCommitment[],
  facilityBonus: FacilityBonus,
): CrossVendorResult {
  const vendorRebates: CrossVendorMemberResult[] = vendors.map((v) => {
    const compliant = v.currentSpend >= v.minimumSpend
    return {
      vendor: v.vendorName,
      spend: v.currentSpend,
      rebate: compliant ? v.currentSpend * (v.rebateContribution / 100) : 0,
      compliant,
      shortfall: compliant ? 0 : v.minimumSpend - v.currentSpend,
    }
  })
  const vendorRebateTotal = vendorRebates.reduce((s, r) => s + r.rebate, 0)
  const totalSpend = vendors.reduce((s, v) => s + v.currentSpend, 0)
  const allCompliant = vendorRebates.every((r) => r.compliant)
  const bonus =
    allCompliant && facilityBonus.requirement === "all_compliant"
      ? totalSpend * (facilityBonus.rate / 100)
      : 0
  return {
    vendorRebates,
    vendorRebateTotal,
    facilityBonus: bonus,
    totalRebate: vendorRebateTotal + bonus,
    allCompliant,
    totalSpend,
  }
}

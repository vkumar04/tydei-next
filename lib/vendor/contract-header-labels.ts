import {
  isPercentRebateType,
  toDisplayRebateValue,
} from "@/lib/contracts/rebate-value-normalize"

export function contractValueShareLabel(spend: number, contractValue: number): string {
  if (!(contractValue > 0)) return ""
  return `${((spend / contractValue) * 100).toFixed(1)}% of contract value`
}

export function effectiveRateLabel(ratePct: number): string {
  return `${ratePct.toFixed(2)}% effective rate`
}

export const EFFECTIVE_RATE_HIDDEN_NOTE =
  "Effective rate not shown: the facility measures this rebate on all of its purchases in the contract's scope, not only the contract-tagged purchases counted in Sales to Date."

export const VENDOR_CAPITAL_SPLIT_NOTE =
  "Capital paydown counts only rebates on contracts you can see. The facility's split also counts rebates on its other contracts paying down the same equipment, so its cash and capital figures can differ from these."

const RATE_EPSILON_PCT = 0.005

export interface VendorEffectiveRate {
  ratePct: number | null
  hidden: boolean
}

export interface TopTierRateTerm {
  termType: string
  tiers: readonly { rebateType: string; rebateValue: unknown }[]
}

export function topTierRatePct(
  terms: readonly TopTierRateTerm[],
  carveOutMaxFraction: number | null = null,
): number | null {
  let top: number | null = null
  const consider = (pct: number) => {
    if (Number.isFinite(pct) && (top === null || pct > top)) top = pct
  }
  let hasCarveOut = false
  for (const term of terms) {
    if (term.termType === "carve_out") {
      hasCarveOut = true
      continue
    }
    for (const tier of term.tiers) {
      if (!isPercentRebateType(tier.rebateType)) continue
      consider(toDisplayRebateValue(tier.rebateType, Number(tier.rebateValue ?? 0)))
    }
  }
  if (hasCarveOut && carveOutMaxFraction !== null) consider(carveOutMaxFraction * 100)
  return top
}

export function vendorEffectiveRate(
  rebateEarned: number,
  spend: number,
  topTierPct: number | null,
): VendorEffectiveRate {
  if (!(spend > 0)) return { ratePct: null, hidden: false }
  const ratePct = (rebateEarned / spend) * 100
  if (!Number.isFinite(ratePct)) return { ratePct: null, hidden: false }
  const ceiling = Math.min(100, topTierPct ?? 100)
  if (ratePct > ceiling + RATE_EPSILON_PCT) return { ratePct: null, hidden: true }
  return { ratePct, hidden: false }
}

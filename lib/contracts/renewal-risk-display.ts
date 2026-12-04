import type { RenewalRiskInputKey, RenewalRiskInputWeight } from "@/lib/contracts/renewal-risk"

export const RENEWAL_RISK_INPUT_LABELS: Record<RenewalRiskInputKey, string> = {
  daysToExpiration: "days to expiration",
  compliance: "compliance",
  priceVariance: "price variance",
  responsiveness: "Vendor responsiveness",
  rebateUtilization: "rebate utilization",
  issues: "open issues",
}

const RENEWAL_RISK_FIXED_INPUTS: ReadonlySet<RenewalRiskInputKey> = new Set(["responsiveness"])

export function renewalRiskWeightsNote(inputs: readonly RenewalRiskInputWeight[]): string {
  const parts = inputs.map(
    (i) =>
      `${RENEWAL_RISK_INPUT_LABELS[i.key]} ${Math.round(i.weight * 1000) / 10}%${
        RENEWAL_RISK_FIXED_INPUTS.has(i.key) ? " (fixed)" : ""
      }`,
  )
  return `Weighted composite — ${parts.join(" · ")}.`
}

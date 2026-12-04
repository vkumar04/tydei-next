import { severityFor } from "@/lib/contracts/price-variance"

export type CogVarianceBand =
  | "significant_discount"
  | "minor_discount"
  | "at_contract"
  | "minor_overcharge"
  | "significant_overcharge"

export function cogPriceVarianceBand(
  unitPrice: number,
  contractPrice: number,
): { variancePct: number; band: CogVarianceBand } {
  if (contractPrice <= 0) return { variancePct: 0, band: "at_contract" }
  const variancePct = ((unitPrice - contractPrice) / contractPrice) * 100
  let band: CogVarianceBand
  const severity = severityFor(Math.abs(variancePct))
  if (severity === "acceptable") band = "at_contract"
  else if (variancePct < 0) band = severity === "critical" ? "significant_discount" : "minor_discount"
  else band = severity === "critical" ? "significant_overcharge" : "minor_overcharge"
  return { variancePct, band }
}

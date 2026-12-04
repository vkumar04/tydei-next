export type CogVarianceBand =
  | "significant_discount"
  | "minor_discount"
  | "at_contract"
  | "minor_overcharge"
  | "significant_overcharge"

export const COG_BAND_AT_CONTRACT_PCT = 0.5

export const COG_BAND_SIGNIFICANT_PCT = 5

export function cogPriceVarianceBand(
  unitPrice: number,
  contractPrice: number,
): { variancePct: number; band: CogVarianceBand } {
  if (contractPrice <= 0) return { variancePct: 0, band: "at_contract" }
  const variancePct = ((unitPrice - contractPrice) / contractPrice) * 100
  let band: CogVarianceBand
  if (Math.abs(variancePct) < COG_BAND_AT_CONTRACT_PCT) band = "at_contract"
  else if (variancePct <= -COG_BAND_SIGNIFICANT_PCT) band = "significant_discount"
  else if (variancePct < 0) band = "minor_discount"
  else if (variancePct <= COG_BAND_SIGNIFICANT_PCT) band = "minor_overcharge"
  else band = "significant_overcharge"
  return { variancePct, band }
}

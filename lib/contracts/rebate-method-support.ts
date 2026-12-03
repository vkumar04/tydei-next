export const MARGINAL_METHOD_TERM_TYPES = [
  "spend_rebate",
  "volume_rebate",
  "rebate_per_use",
  "capitated_pricing_rebate",
  "po_rebate",
  "payment_rebate",
] as const

export function supportsRebateMethodChoice(termType: string | null | undefined): boolean {
  return (MARGINAL_METHOD_TERM_TYPES as readonly string[]).includes(termType ?? "")
}

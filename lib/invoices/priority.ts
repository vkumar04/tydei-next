export type InvoicePriority = "high" | "medium" | "low" | "none"

export function classifyInvoicePriority(input: {
  variancePct: number
  nonMatchingItem?: boolean
}): InvoicePriority {
  if (input.nonMatchingItem) return "high"
  const abs = Math.abs(input.variancePct)
  if (abs > 5) return "high"
  if (abs > 2) return "medium"
  if (abs > 0) return "low"
  return "none"
}

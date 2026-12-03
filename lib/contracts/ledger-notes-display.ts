import {
  AUTO_ACCRUAL_PREFIX,
  AUTO_CARVE_OUT_PREFIX,
  AUTO_INVOICE_PREFIX,
  AUTO_PO_PREFIX,
  AUTO_THRESHOLD_PREFIX,
  AUTO_TRUE_UP_PREFIX,
  AUTO_VOLUME_PREFIX,
  MANUAL_ADJUSTMENT_PREFIX,
  engineAccrualPrefixOf,
} from "@/lib/contracts/recompute/auto-accrual-prefixes"

const ENGINE_NOTE_LABELS: Record<string, string> = {
  [AUTO_ACCRUAL_PREFIX]: "Calculated accrual",
  [AUTO_THRESHOLD_PREFIX]: "Calculated threshold accrual",
  [AUTO_VOLUME_PREFIX]: "Calculated volume accrual",
  [AUTO_CARVE_OUT_PREFIX]: "Calculated carve-out accrual",
  [AUTO_PO_PREFIX]: "Calculated purchase-order accrual",
  [AUTO_INVOICE_PREFIX]: "Calculated invoice accrual",
  [AUTO_TRUE_UP_PREFIX]: "Period true-up",
}

export function rebateNotesForDisplay(notes: string | null | undefined): string | null {
  if (!notes) return null
  const prefix = engineAccrualPrefixOf(notes)
  if (prefix) return ENGINE_NOTE_LABELS[prefix] ?? "Calculated accrual"
  if (notes.startsWith(MANUAL_ADJUSTMENT_PREFIX)) {
    const rest = notes.slice(MANUAL_ADJUSTMENT_PREFIX.length).trim()
    return rest ? `Adjustment: ${rest}` : "Adjustment"
  }
  return notes
}

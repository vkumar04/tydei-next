export const AUTO_ACCRUAL_PREFIX = "[auto-accrual]"
export const AUTO_THRESHOLD_PREFIX = "[auto-threshold-accrual]"
export const AUTO_VOLUME_PREFIX = "[auto-volume-accrual]"
export const AUTO_CARVE_OUT_PREFIX = "[auto-carve-out-accrual]"
export const AUTO_PO_PREFIX = "[auto-po-accrual]"
export const AUTO_INVOICE_PREFIX = "[auto-invoice-accrual]"
export const AUTO_TRUE_UP_PREFIX = "[auto-true-up]"

export const AUTO_ACCRUAL_PREFIXES = [
  AUTO_ACCRUAL_PREFIX,
  AUTO_THRESHOLD_PREFIX,
  AUTO_VOLUME_PREFIX,
  AUTO_CARVE_OUT_PREFIX,
  AUTO_PO_PREFIX,
  AUTO_INVOICE_PREFIX,
  AUTO_TRUE_UP_PREFIX,
] as const

export const MANUAL_ADJUSTMENT_PREFIX = "[adjustment]"

export function engineAccrualPrefixOf(notes: string | null | undefined): string | null {
  if (!notes) return null
  return AUTO_ACCRUAL_PREFIXES.find((p) => notes.startsWith(p)) ?? null
}

export function isEngineAccrualNotes(notes: string | null | undefined): boolean {
  return engineAccrualPrefixOf(notes) !== null
}

export function preserveEngineAccrualPrefix(
  previousNotes: string | null | undefined,
  nextNotes: string,
): string {
  const prefix = engineAccrualPrefixOf(previousNotes)
  if (!prefix || nextNotes.startsWith(prefix)) return nextNotes
  return `${prefix} ${nextNotes}`.trimEnd()
}

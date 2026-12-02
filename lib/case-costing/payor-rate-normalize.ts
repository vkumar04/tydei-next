import type { PayorCptRate } from "./reimbursement-lookup"

export interface StoredPayorRate {
  cpt?: string
  cptCode?: string
  rate?: number
  reimbursement?: number
  description?: string
  effectiveDate?: string | Date | null
  effectiveFrom?: string | Date | null
}

export function parseEffectiveFrom(raw: unknown): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  if (typeof raw === "string" && raw.trim()) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return null
}

export function normalizePayorCptRates(
  raw: StoredPayorRate[] | null | undefined,
  payorType: string,
): PayorCptRate[] {
  return (raw ?? []).map((r) => ({
    payorType: String(payorType),
    cptCode: String(r.cptCode ?? r.cpt ?? ""),
    reimbursement: Number(r.reimbursement ?? r.rate ?? 0),
    effectiveFrom: parseEffectiveFrom(r.effectiveDate ?? r.effectiveFrom),
  }))
}

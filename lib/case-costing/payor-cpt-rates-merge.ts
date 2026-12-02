import { payorDayKey } from "./payor-contract-term"

export interface IncomingPayorCptRate {
  cptCode: string
  rate: number
  description?: string
  effectiveDate?: string
}

type StoredRate = Record<string, unknown>

function rateCode(r: StoredRate): string {
  const raw = r.cptCode ?? r.cpt
  return typeof raw === "string" ? raw.trim().toUpperCase() : ""
}

function rateEffectiveDay(r: StoredRate): string {
  const raw = r.effectiveDate ?? r.effectiveFrom
  if (typeof raw === "string" || raw instanceof Date) return payorDayKey(raw) ?? ""
  return ""
}

export function payorCptRateKey(r: StoredRate): string {
  return `${rateCode(r)}|${rateEffectiveDay(r)}`
}

export interface MergedPayorCptRates {
  rates: StoredRate[]
  added: number
  replaced: number
}

export function mergePayorCptRates(
  existing: unknown,
  incoming: readonly IncomingPayorCptRate[],
): MergedPayorCptRates {
  const merged = new Map<string, StoredRate>()
  const stored: unknown[] = Array.isArray(existing) ? existing : []
  for (const row of stored) {
    if (!row || typeof row !== "object") continue
    const r = row as StoredRate
    merged.set(payorCptRateKey(r), r)
  }
  const existingKeys = new Set(merged.keys())
  const touched = new Set<string>()
  for (const raw of incoming) {
    const row: StoredRate = {
      cptCode: raw.cptCode.trim(),
      rate: raw.rate,
      ...(raw.description !== undefined && { description: raw.description }),
      ...(raw.effectiveDate !== undefined && {
        effectiveDate: raw.effectiveDate,
      }),
    }
    const key = payorCptRateKey(row)
    merged.set(key, row)
    touched.add(key)
  }
  let replaced = 0
  for (const key of touched) if (existingKeys.has(key)) replaced++
  return {
    rates: [...merged.values()],
    added: touched.size - replaced,
    replaced,
  }
}

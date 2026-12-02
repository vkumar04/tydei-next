export type PayorType =
  | "commercial"
  | "medicare"
  | "medicaid"
  | "private"
  | "workers_comp"
  | "other"

export interface CaseWithPayor {
  payorType: PayorType | null
  totalReimbursement: number
}

export interface PayorMixSummary {
  shares: Record<PayorType, number>
  reimbursementByPayor: Record<PayorType, number>
  totalCases: number
  totalReimbursement: number
  casesWithoutPayor: number
}

const PAYOR_TYPES: readonly PayorType[] = [
  "commercial",
  "medicare",
  "medicaid",
  "private",
  "workers_comp",
  "other",
] as const

const COMMERCIAL_ALIASES = [
  "commercial",
  "blue_cross",
  "blue cross",
  "bcbs",
  "anthem",
  "wellpoint",
  "aetna",
  "united",
  "unitedhealth",
  "uhc",
  "cigna",
  "humana",
  "oscar",
  "ppo",
  "hmo",
  "epo",
  "pos",
]

export const UNKNOWN_PAYOR_LABEL = "Unknown"

const UNKNOWN_PAYOR_TOKENS = new Set([
  "unknown",
  "unknown payor",
  "n/a",
  "na",
  "none",
  "null",
  "-",
  "--",
  "tbd",
  "not available",
  "not provided",
  "self pay unknown",
])

function payorToken(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ")
}

export function normalizeImportedPayorClass(
  raw: string | null | undefined,
): string | null {
  const trimmed = raw?.trim() ?? ""
  if (!trimmed || UNKNOWN_PAYOR_TOKENS.has(payorToken(trimmed))) return null
  return trimmed
}

export function classifyPayorClass(
  payorClass: string | null | undefined,
): PayorType | null {
  const normalized = normalizeImportedPayorClass(payorClass)
  if (!normalized) return null
  const cls = normalized.toLowerCase()

  if (cls.includes("medicaid")) return "medicaid"
  if (cls.includes("medicare")) return "medicare"
  if (
    cls.includes("workers_comp") ||
    cls.includes("workers comp") ||
    cls.includes("workers' comp") ||
    cls.includes("work comp") ||
    cls === "wc"
  ) {
    return "workers_comp"
  }
  if (
    cls.includes("self-pay") ||
    cls.includes("self pay") ||
    cls.includes("selfpay") ||
    cls.includes("private pay") ||
    cls === "private" ||
    cls === "cash" ||
    cls === "uninsured"
  ) {
    return "private"
  }

  if (COMMERCIAL_ALIASES.some((a) => cls.includes(a))) return "commercial"

  return "other"
}

function emptyPayorRecord(): Record<PayorType, number> {
  return {
    commercial: 0,
    medicare: 0,
    medicaid: 0,
    private: 0,
    workers_comp: 0,
    other: 0,
  }
}

export function computePayorMix(cases: CaseWithPayor[]): PayorMixSummary {
  const shares = emptyPayorRecord()
  const reimbursementByPayor = emptyPayorRecord()
  const countByPayor = emptyPayorRecord()

  let totalClassifiedCases = 0
  let casesWithoutPayor = 0
  let totalReimbursement = 0

  for (const c of cases) {
    const reimbursement = Number.isFinite(c.totalReimbursement)
      ? c.totalReimbursement
      : 0
    totalReimbursement += reimbursement

    if (c.payorType === null) {
      casesWithoutPayor += 1
      continue
    }

    countByPayor[c.payorType] += 1
    reimbursementByPayor[c.payorType] += reimbursement
    totalClassifiedCases += 1
  }

  if (totalClassifiedCases > 0) {
    for (const p of PAYOR_TYPES) {
      shares[p] = countByPayor[p] / totalClassifiedCases
    }
  }

  return {
    shares,
    reimbursementByPayor,
    totalCases: cases.length,
    totalReimbursement,
    casesWithoutPayor,
  }
}

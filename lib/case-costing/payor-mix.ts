import { canonicalizePayorWords } from "./payor-name"
import { reimbursementBasisSplit } from "./priced-margin"
import type { ReimbursementBasis } from "./reimbursement-basis"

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
  reimbursementBasis: ReimbursementBasis
}

export interface PayorMixSummary {
  shares: Record<PayorType, number>
  reimbursementByPayor: Record<PayorType, number>
  estimatedReimbursementByPayor: Record<PayorType, number>
  estimatedCasesByPayor: Record<PayorType, number>
  totalCases: number
  totalReimbursement: number
  contractedReimbursement: number
  estimatedReimbursement: number
  estimatedCaseCount: number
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

const MEDICAID_PATTERNS = [
  /medicaid/,
  /\b(mcaid|mcd|masshealth|tenncare|ahcccs|soonercare|badgercare|chip)\b/,
  /\bmedi cal\b/,
  /\bhusky health\b/,
]

const MEDICARE_PATTERNS = [
  /medicare/,
  /\b(mcare|mcr|mapd)\b/,
  /\bgold plus\b/,
  /\bsenior advantage\b/,
]

const MARKETPLACE_PATTERN = /\b(marketplace|exchange)\b/

const MEDICAID_MANAGED_BRAND_PATTERNS = [
  /\baetna better health\b/,
  /\b(united\w*|uhc)\b.*\bcommunity plan\b/,
  /\buhccp\b/,
  /\b(molina|amerigroup|caresource|healthkeepers)\b/,
  /\bhealthy blue\b/,
]

const WORKERS_COMP_PATTERNS = [
  /\bwork(er|ers|man|mans|men|mens)? comp(ensation)?\b/,
  /\bwc\b/,
  /^w c$/,
  /\blabor and industries\b/,
]

const SELF_PAY_PATTERNS = [
  /\bself ?pay\b/,
  /^self$/,
  /^private$/,
  /\bprivate pay\b/,
  /^cash( pay| payment| patient)?$/,
  /\buninsured\b/,
  /\bno insurance\b/,
  /\bout of pocket\b/,
  /\bpatient (pay|responsibility)\b/,
]

const COMMERCIAL_BRAND_PATTERNS = [
  /\bblue ?(cross|shield)\b/,
  /\bbc ?bs\b/,
  /\bbcbs[a-z]{0,2}\b/,
  /\bunited ?health\w*/,
  /\bhealth ?net\b/,
  /\bharvard pilgrim\b/,
  /\b(anthem|wellpoint|aetna|united|uhc|cigna|humana|oscar|kaiser|highmark|carefirst|premera|regence|connecticare|oxford|ambetter|multiplan|umr|meritain|medica|geisinger|emblemhealth|healthpartners)\b/,
]

const COMMERCIAL_PATTERNS = [
  /\b(commercial|comm|ppo|hmo|epo|pos|hdhp|employer)\b/,
  /\bprivate (insurance|insurer|ins|payer|payor|health|carrier)\b/,
  /\bself (funded|insured)\b/,
  /\bgroup health\b/,
  /\bmanaged care\b/,
  ...COMMERCIAL_BRAND_PATTERNS,
]

function matchesAny(patterns: readonly RegExp[], text: string): boolean {
  return patterns.some((p) => p.test(text))
}

function matchesMedicaidManagedBrand(text: string): boolean {
  return (
    !MARKETPLACE_PATTERN.test(text) &&
    matchesAny(MEDICAID_MANAGED_BRAND_PATTERNS, text)
  )
}

export function hasCommercialPayorBrand(text: string): boolean {
  return matchesAny(COMMERCIAL_BRAND_PATTERNS, text)
}

const MA_BEFORE_PLAN_TOKEN = /\bma (hmo|ppo|pffs|snp)\b/

const MA_STATE_SUFFIX_PATTERNS = [
  /\bof ma\b/,
  /\bblue ?(cross|shield)\b/,
  /\bbc ?bs/,
  /\b(anthem|tufts)\b/,
  /\bharvard pilgrim\b/,
]

const MA_SHORTHAND_BRANDS = /\b(humana|aetna|uhc|united\w*|cigna|wellcare)\b/

export function isMedicareAdvantageShorthand(text: string): boolean {
  if (!/\bma\b/.test(text)) return false
  if (matchesMedicaidManagedBrand(text)) return false
  if (matchesAny(MA_STATE_SUFFIX_PATTERNS, text)) return false
  return MA_BEFORE_PLAN_TOKEN.test(text) || MA_SHORTHAND_BRANDS.test(text)
}

export function isMedicaidManagedBrand(
  payorClass: string | null | undefined,
): boolean {
  return matchesMedicaidManagedBrand(canonicalizePayorWords(payorClass))
}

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
  const text = canonicalizePayorWords(normalized)

  if (matchesAny(MEDICAID_PATTERNS, text)) return "medicaid"
  if (matchesAny(MEDICARE_PATTERNS, text)) return "medicare"
  if (isMedicareAdvantageShorthand(text)) return "medicare"
  if (matchesAny(WORKERS_COMP_PATTERNS, text)) return "workers_comp"
  if (matchesAny(SELF_PAY_PATTERNS, text)) return "private"
  if (MARKETPLACE_PATTERN.test(text)) return "commercial"
  if (matchesMedicaidManagedBrand(text)) return "medicaid"
  if (matchesAny(COMMERCIAL_PATTERNS, text)) return "commercial"

  return "other"
}

const PAYOR_MIX_CLASS_BY_CONTRACT_TYPE: Readonly<Record<string, PayorType>> = {
  commercial: "commercial",
  medicare_advantage: "medicare",
  medicaid_managed: "medicaid",
  workers_comp: "workers_comp",
}

export function payorMixClassForContractType(
  contractPayorType: string | null | undefined,
): PayorType | null {
  if (!contractPayorType) return null
  return Object.hasOwn(PAYOR_MIX_CLASS_BY_CONTRACT_TYPE, contractPayorType)
    ? PAYOR_MIX_CLASS_BY_CONTRACT_TYPE[contractPayorType]
    : null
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
  const estimatedReimbursementByPayor = emptyPayorRecord()
  const estimatedCasesByPayor = emptyPayorRecord()
  const countByPayor = emptyPayorRecord()

  const pricedInput = (c: CaseWithPayor) => ({
    totalSpend: 0,
    totalReimbursement: c.totalReimbursement,
    reimbursementBasis: c.reimbursementBasis,
  })
  const total = reimbursementBasisSplit(cases.map(pricedInput))

  let totalClassifiedCases = 0
  let casesWithoutPayor = 0
  for (const c of cases) {
    if (c.payorType === null) {
      casesWithoutPayor += 1
      continue
    }
    countByPayor[c.payorType] += 1
    totalClassifiedCases += 1
  }

  for (const p of PAYOR_TYPES) {
    const split = reimbursementBasisSplit(
      cases.filter((c) => c.payorType === p).map(pricedInput),
    )
    reimbursementByPayor[p] = split.pricedReimbursement
    estimatedReimbursementByPayor[p] = split.estimatedReimbursement
    estimatedCasesByPayor[p] = split.estimatedCaseCount
    if (totalClassifiedCases > 0) shares[p] = countByPayor[p] / totalClassifiedCases
  }

  return {
    shares,
    reimbursementByPayor,
    estimatedReimbursementByPayor,
    estimatedCasesByPayor,
    totalCases: cases.length,
    totalReimbursement: total.pricedReimbursement,
    contractedReimbursement: total.contractedReimbursement,
    estimatedReimbursement: total.estimatedReimbursement,
    estimatedCaseCount: total.estimatedCaseCount,
    casesWithoutPayor,
  }
}

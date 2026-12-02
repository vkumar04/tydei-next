import { classifyPayorClass, type PayorType as CasePayorType } from "./payor-mix"
import { canonicalizePayorName, payorNameTokens } from "./payor-name"

export type PayorContractType =
  | "commercial"
  | "medicare_advantage"
  | "medicaid_managed"
  | "workers_comp"

export interface PayorContractIdentity {
  payorType: PayorContractType | string
  payorName: string
}

export interface CasePayorProfile {
  payorClass: CasePayorType | null
  medicareAdvantage: boolean
  medicaidManaged: boolean
  identityTokens: ReadonlySet<string>
}

const MEDICARE_ADVANTAGE_MARKERS = [
  /\badvantage\b/,
  /\bmedicare adv\b/,
  /\bpart c\b/,
  /\bmedicare replacement\b/,
  /\bmedicare hmo\b/,
  /\bmedicare ppo\b/,
  /\bmanaged medicare\b/,
]

const MEDICAID_MANAGED_MARKERS = [
  /\bmanaged\b/,
  /\bmco\b/,
  /\bhmo\b/,
  /\bhealth plan\b/,
]

const GENERIC_PAYOR_TOKENS = new Set([
  "medicare",
  "medicaid",
  "advantage",
  "adv",
  "part",
  "a",
  "b",
  "c",
  "d",
  "replacement",
  "managed",
  "care",
  "mco",
  "hmo",
  "ppo",
  "epo",
  "pos",
  "commercial",
  "workers",
  "worker",
  "comp",
  "compensation",
  "wc",
  "self",
  "pay",
  "selfpay",
  "private",
  "cash",
  "uninsured",
  "other",
  "insured",
])

const identityCache = new Map<string, ReadonlySet<string>>()

function identityTokens(raw: string | null | undefined): ReadonlySet<string> {
  const key = raw ?? ""
  const cached = identityCache.get(key)
  if (cached) return cached
  const tokens = new Set(
    payorNameTokens(raw).filter((t) => !GENERIC_PAYOR_TOKENS.has(t)),
  )
  if (identityCache.size > 5000) identityCache.clear()
  identityCache.set(key, tokens)
  return tokens
}

function isSubset(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const t of a) if (!b.has(t)) return false
  return true
}

function tokensMatch(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return false
  return isSubset(a, b) || isSubset(b, a)
}

export function payorNameMatches(
  caseText: string | null | undefined,
  contractPayorName: string | null | undefined,
): boolean {
  return tokensMatch(identityTokens(caseText), identityTokens(contractPayorName))
}

export function casePayorProfile(
  payorClass: string | null | undefined,
): CasePayorProfile {
  const cls = classifyPayorClass(payorClass)
  const text = canonicalizePayorName(payorClass)
  return {
    payorClass: cls,
    medicareAdvantage:
      cls === "medicare" && MEDICARE_ADVANTAGE_MARKERS.some((m) => m.test(text)),
    medicaidManaged:
      cls === "medicaid" && MEDICAID_MANAGED_MARKERS.some((m) => m.test(text)),
    identityTokens: cls === null ? new Set() : identityTokens(payorClass),
  }
}

function nameMatched<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): T[] {
  return items.filter((i) =>
    tokensMatch(profile.identityTokens, identityTokens(i.payorName)),
  )
}

function narrowWithinClass<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): T[] {
  const named = nameMatched(items, profile)
  return named.length > 0 ? named : [...items]
}

function ofType<T extends PayorContractIdentity>(
  items: readonly T[],
  type: PayorContractType,
): T[] {
  return items.filter((i) => i.payorType === type)
}

export function compatiblePayorContracts<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): T[] {
  switch (profile.payorClass) {
    case null:
    case "private":
      return []
    case "commercial":
      return narrowWithinClass(ofType(items, "commercial"), profile)
    case "workers_comp":
      return narrowWithinClass(ofType(items, "workers_comp"), profile)
    case "medicare": {
      const ma = ofType(items, "medicare_advantage")
      return profile.medicareAdvantage
        ? narrowWithinClass(ma, profile)
        : nameMatched(ma, profile)
    }
    case "medicaid": {
      const managed = ofType(items, "medicaid_managed")
      return profile.medicaidManaged
        ? narrowWithinClass(managed, profile)
        : nameMatched(managed, profile)
    }
    case "other":
      return nameMatched(items, profile)
  }
}

export function casesCompatibleWithPayorContract<
  T extends PayorContractIdentity & { id: string },
>(
  payorContractId: string,
  facilityContracts: readonly T[],
): (payorClass: string | null | undefined) => boolean {
  const memo = new Map<string, boolean>()
  return (payorClass) => {
    const key = payorClass ?? ""
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const ok = compatiblePayorContracts(
      facilityContracts,
      casePayorProfile(payorClass),
    ).some((c) => c.id === payorContractId)
    memo.set(key, ok)
    return ok
  }
}

import {
  classifyPayorClass,
  payorMixClassForContractType,
  type PayorType as CasePayorType,
} from "./payor-mix"
import {
  isPayorBrandToken,
  payorNamePhrase,
  payorNameTokens,
} from "./payor-name"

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
  identity: PayorIdentity
}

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
  "work",
  "workman",
  "workmans",
  "workmen",
  "workmens",
  "wc",
  "w",
  "mcr",
  "mcd",
  "mcare",
  "mcaid",
  "ma",
  "mapd",
  "pffs",
  "snp",
  "hdhp",
  "comm",
  "ins",
  "insurer",
  "payer",
  "payor",
  "self",
  "pay",
  "selfpay",
  "private",
  "cash",
  "uninsured",
  "other",
  "insured",
])

interface PayorIdentity {
  tokens: ReadonlySet<string>
  phrase: readonly string[]
}

const EMPTY_IDENTITY: PayorIdentity = { tokens: new Set(), phrase: [] }

const identityCache = new Map<string, PayorIdentity>()

function payorIdentity(raw: string | null | undefined): PayorIdentity {
  const key = raw ?? ""
  const cached = identityCache.get(key)
  if (cached) return cached
  const identity: PayorIdentity = {
    tokens: new Set(
      payorNameTokens(raw).filter((t) => !GENERIC_PAYOR_TOKENS.has(t)),
    ),
    phrase: payorNamePhrase(raw).filter((t) => !GENERIC_PAYOR_TOKENS.has(t)),
  }
  if (identityCache.size > 5000) identityCache.clear()
  identityCache.set(key, identity)
  return identity
}

function isSubset(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  for (const t of a) if (!b.has(t)) return false
  return true
}

function containsPhrase(
  haystack: readonly string[],
  needle: readonly string[],
): boolean {
  if (needle.length === 0 || needle.length > haystack.length) return false
  for (let start = 0; start + needle.length <= haystack.length; start++) {
    if (needle.every((t, i) => haystack[start + i] === t)) return true
  }
  return false
}

function identitiesMatch(a: PayorIdentity, b: PayorIdentity): boolean {
  if (a.tokens.size === 0 || b.tokens.size === 0) return false
  const [narrow, wide] = a.tokens.size <= b.tokens.size ? [a, b] : [b, a]
  if (!isSubset(narrow.tokens, wide.tokens)) return false
  if (narrow.tokens.size >= 2) return true
  const [only] = narrow.tokens
  if (isPayorBrandToken(only)) return true
  return (
    containsPhrase(wide.phrase, narrow.phrase) ||
    containsPhrase(narrow.phrase, wide.phrase)
  )
}

export function payorNameMatches(
  caseText: string | null | undefined,
  contractPayorName: string | null | undefined,
): boolean {
  return identitiesMatch(payorIdentity(caseText), payorIdentity(contractPayorName))
}

export function casePayorProfile(
  payorClass: string | null | undefined,
): CasePayorProfile {
  const cls = classifyPayorClass(payorClass)
  return {
    payorClass: cls,
    identity: cls === null ? EMPTY_IDENTITY : payorIdentity(payorClass),
  }
}

export type PayorContractSelectionBasis = "linked" | "name_matched" | "none"

export interface PayorContractSelection<T> {
  basis: PayorContractSelectionBasis
  contracts: T[]
}

function nameMatchedOnly<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): PayorContractSelection<T> {
  const named = items.filter((i) =>
    identitiesMatch(profile.identity, payorIdentity(i.payorName)),
  )
  return named.length > 0
    ? { basis: "name_matched", contracts: named }
    : { basis: "none", contracts: [] }
}

function ofType<T extends PayorContractIdentity>(
  items: readonly T[],
  type: PayorContractType,
): T[] {
  return items.filter((i) => i.payorType === type)
}

export function compatiblePayorContractSelection<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): PayorContractSelection<T> {
  switch (profile.payorClass) {
    case null:
    case "private":
      return { basis: "none", contracts: [] }
    case "commercial":
      return nameMatchedOnly(ofType(items, "commercial"), profile)
    case "workers_comp":
      return nameMatchedOnly(ofType(items, "workers_comp"), profile)
    case "medicare":
      return nameMatchedOnly(ofType(items, "medicare_advantage"), profile)
    case "medicaid":
      return nameMatchedOnly(ofType(items, "medicaid_managed"), profile)
    case "other":
      return nameMatchedOnly(items, profile)
  }
}

export function compatiblePayorContracts<T extends PayorContractIdentity>(
  items: readonly T[],
  profile: CasePayorProfile,
): T[] {
  return compatiblePayorContractSelection(items, profile).contracts
}

export interface CasePayorLink {
  payorClass: string | null | undefined
  payorContractId: string | null | undefined
}

export function linkedPayorContract<T extends { id: string }>(
  facilityContracts: readonly T[],
  payorContractId: string | null | undefined,
): T | null {
  if (!payorContractId) return null
  return facilityContracts.find((c) => c.id === payorContractId) ?? null
}

export function payorContractSelectionForCase<
  T extends PayorContractIdentity & { id: string },
>(facilityContracts: readonly T[], c: CasePayorLink): PayorContractSelection<T> {
  const linked = linkedPayorContract(facilityContracts, c.payorContractId)
  if (linked) return { basis: "linked", contracts: [linked] }
  return compatiblePayorContractSelection(
    facilityContracts,
    casePayorProfile(c.payorClass),
  )
}

export function payorContractsForCase<
  T extends PayorContractIdentity & { id: string },
>(facilityContracts: readonly T[], c: CasePayorLink): T[] {
  return payorContractSelectionForCase(facilityContracts, c).contracts
}

export function casePayorMixClass<T extends { id: string; payorType: string }>(
  facilityContracts: readonly T[],
  c: CasePayorLink,
): CasePayorType | null {
  const linked = linkedPayorContract(facilityContracts, c.payorContractId)
  return (
    (linked ? payorMixClassForContractType(linked.payorType) : null) ??
    classifyPayorClass(c.payorClass)
  )
}

export function casesCompatibleWithPayorContract<
  T extends PayorContractIdentity & { id: string },
>(
  payorContractId: string,
  facilityContracts: readonly T[],
): (c: CasePayorLink) => boolean {
  const memo = new Map<string, boolean>()
  return (c) => {
    const linked = linkedPayorContract(facilityContracts, c.payorContractId)
    if (linked) return linked.id === payorContractId
    const key = c.payorClass ?? ""
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const ok = compatiblePayorContracts(
      facilityContracts,
      casePayorProfile(c.payorClass),
    ).some((x) => x.id === payorContractId)
    memo.set(key, ok)
    return ok
  }
}

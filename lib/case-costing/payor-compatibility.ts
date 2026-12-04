import {
  classifyPayorClass,
  payorMixClassForContractType,
  type PayorType as CasePayorType,
} from "./payor-mix"

export type PayorContractType =
  | "commercial"
  | "medicare_advantage"
  | "medicaid_managed"
  | "workers_comp"

export type PayorContractSelectionBasis = "linked" | "pooled" | "none"

export interface PayorContractSelection<T> {
  basis: PayorContractSelectionBasis
  contracts: T[]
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

export function payorContractSelectionForCase<T extends { id: string }>(
  facilityContracts: readonly T[],
  c: CasePayorLink,
): PayorContractSelection<T> {
  const linked = linkedPayorContract(facilityContracts, c.payorContractId)
  if (linked) return { basis: "linked", contracts: [linked] }
  if (facilityContracts.length === 0) return { basis: "none", contracts: [] }
  return { basis: "pooled", contracts: [...facilityContracts] }
}

export function payorContractsForCase<T extends { id: string }>(
  facilityContracts: readonly T[],
  c: CasePayorLink,
): T[] {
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

export function casesCompatibleWithPayorContract<T extends { id: string }>(
  payorContractId: string,
  facilityContracts: readonly T[],
): (c: CasePayorLink) => boolean {
  return (c) => {
    const linked = linkedPayorContract(facilityContracts, c.payorContractId)
    return linked ? linked.id === payorContractId : true
  }
}

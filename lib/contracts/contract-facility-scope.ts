export interface ContractFacilityLinks {
  facilityId: string | null
  contractFacilities?: readonly { facilityId: string }[] | null
}

export function contractParticipatingFacilityIds(
  contract: ContractFacilityLinks,
): string[] {
  const secondary = Array.from(
    new Set((contract.contractFacilities ?? []).map((cf) => cf.facilityId)),
  )
    .filter((id) => id !== contract.facilityId)
    .sort()
  return contract.facilityId ? [contract.facilityId, ...secondary] : secondary
}

export function contractAnchorFacilityId(contract: ContractFacilityLinks): string | null {
  return contractParticipatingFacilityIds(contract)[0] ?? null
}

export function contractAccrualFacilityIds(
  contract: ContractFacilityLinks,
  callerFacilityId: string,
): string[] {
  const ids = contractParticipatingFacilityIds(contract)
  return ids.length > 0 ? ids : [callerFacilityId]
}

export function cogFacilityWhere(
  facilityIds: string | readonly string[],
): { facilityId: string | { in: string[] } } {
  const ids =
    typeof facilityIds === "string" ? [facilityIds] : Array.from(new Set(facilityIds))
  return { facilityId: ids.length === 1 ? ids[0] : { in: ids } }
}

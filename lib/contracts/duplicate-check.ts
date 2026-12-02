import { datesOverlap, facilitiesOverlap } from "./date-range"

export interface ContractForDuplicateCheck {
  id: string
  vendorId: string
  contractType: string
  status: string
  effectiveDate: Date
  expirationDate: Date | null
  facilityIds: string[]
}

export interface NewContractInput {
  vendorId: string
  contractType: string
  effectiveDate: Date
  expirationDate: Date | null
  facilityIds: string[]
}

export interface DuplicateCheckResult {
  isDuplicate: boolean
  conflictId?: string
  reason?: string
}

const ACTIVE_STATUS = "active"

const DUPLICATE_REASON =
  "Overlapping active contract for same vendor+type+facility+dates"

export function isContractDuplicate(
  input: NewContractInput,
  existing: ContractForDuplicateCheck[],
): DuplicateCheckResult {
  const candidates = existing.filter(
    (c) =>
      c.vendorId === input.vendorId &&
      c.contractType === input.contractType &&
      c.status === ACTIVE_STATUS &&
      datesOverlap(
        c.effectiveDate,
        c.expirationDate,
        input.effectiveDate,
        input.expirationDate,
      ) &&
      facilitiesOverlap(c.facilityIds, input.facilityIds),
  )

  if (candidates.length === 0) {
    return { isDuplicate: false }
  }

  return {
    isDuplicate: true,
    conflictId: candidates[0].id,
    reason: DUPLICATE_REASON,
  }
}

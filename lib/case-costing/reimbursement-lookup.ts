export interface PayorCptRate {
  payorType: string
  cptCode: string
  reimbursement: number
  effectiveFrom?: Date | null
  effectiveTo?: Date | null
}

export interface CaseForReimbursement {
  primaryCptCode: string | null
  payorType: string | null
  dateOfSurgery: Date
}

export interface ReimbursementLookupResult {
  reimbursement: number
  source: "exact" | "cpt_only" | "payor_only" | "fallback" | "not_found"
  matchedRate: PayorCptRate | null
}

export function lookupReimbursement(
  caseRec: CaseForReimbursement,
  rates: PayorCptRate[],
): ReimbursementLookupResult {
  const caseDate = caseRec.dateOfSurgery
  const inEffectiveWindow = (r: PayorCptRate): boolean => {
    if (r.effectiveFrom && caseDate < r.effectiveFrom) return false
    if (r.effectiveTo && caseDate > r.effectiveTo) return false
    return true
  }

  if (caseRec.primaryCptCode && caseRec.payorType) {
    const exact = rates.filter(
      (r) =>
        r.cptCode === caseRec.primaryCptCode &&
        r.payorType === caseRec.payorType &&
        inEffectiveWindow(r),
    )
    if (exact.length > 0) {
      const chosen = pickMostRecent(exact)
      return {
        reimbursement: chosen.reimbursement,
        source: "exact",
        matchedRate: chosen,
      }
    }
  }

  if (caseRec.primaryCptCode) {
    const cptOnly = rates.filter(
      (r) => r.cptCode === caseRec.primaryCptCode && inEffectiveWindow(r),
    )
    if (cptOnly.length > 0) {
      const chosen = pickMostRecent(cptOnly)
      return {
        reimbursement: chosen.reimbursement,
        source: "cpt_only",
        matchedRate: chosen,
      }
    }
  }

  if (caseRec.payorType) {
    const payorOnly = rates.filter(
      (r) => r.payorType === caseRec.payorType && inEffectiveWindow(r),
    )
    if (payorOnly.length > 0) {
      const chosen = pickMostRecent(payorOnly)
      return {
        reimbursement: chosen.reimbursement,
        source: "payor_only",
        matchedRate: chosen,
      }
    }
  }

  return {
    reimbursement: 0,
    source: "not_found",
    matchedRate: null,
  }
}

function pickMostRecent(rates: PayorCptRate[]): PayorCptRate {
  return [...rates].sort((a, b) => {
    const ams = a.effectiveFrom ? a.effectiveFrom.getTime() : 0
    const bms = b.effectiveFrom ? b.effectiveFrom.getTime() : 0
    return bms - ams
  })[0]!
}

export function bulkLookupReimbursement(
  cases: Array<CaseForReimbursement & { id: string }>,
  rates: PayorCptRate[],
): Record<string, ReimbursementLookupResult> {
  const result: Record<string, ReimbursementLookupResult> = {}
  for (const c of cases) {
    result[c.id] = lookupReimbursement(c, rates)
  }
  return result
}

export interface FacilityAverages {
  avgCaseCost: number
  avgReimbursementPerCase: number
  avgMarginPct: number
  avgTimeInOrMinutes: number | null
}

export interface CaseForAverages {
  totalSpend: number
  totalReimbursement: number
  timeInOrMinutes?: number | null
}

export function computeFacilityAverages(input: {
  cases: CaseForAverages[]
}): FacilityAverages {
  const cases = input.cases
  const count = cases.length

  if (count === 0) {
    return {
      avgCaseCost: 0,
      avgReimbursementPerCase: 0,
      avgMarginPct: 0,
      avgTimeInOrMinutes: null,
    }
  }

  let totalSpend = 0
  let totalReimbursement = 0
  let timeSum = 0
  let timeCount = 0

  for (const c of cases) {
    totalSpend += c.totalSpend
    totalReimbursement += c.totalReimbursement
    if (c.timeInOrMinutes !== null && c.timeInOrMinutes !== undefined) {
      timeSum += c.timeInOrMinutes
      timeCount += 1
    }
  }

  const avgCaseCost = totalSpend / count
  const avgReimbursementPerCase = totalReimbursement / count
  const avgMarginPct =
    totalReimbursement > 0
      ? ((totalReimbursement - totalSpend) / totalReimbursement) * 100
      : 0
  const avgTimeInOrMinutes = timeCount > 0 ? timeSum / timeCount : null

  return {
    avgCaseCost,
    avgReimbursementPerCase,
    avgMarginPct,
    avgTimeInOrMinutes,
  }
}

import { inferDominantSpecialty, type Specialty } from "./specialty-infer"
import { calculateSurgeonScores, type ScoreColor } from "./score-calc"
import { pricedCaseMargin, surgeonMarginPct } from "./priced-margin"
import type { ReimbursementBasis } from "./reimbursement-basis"

export interface CaseForDerivation {
  surgeonName: string
  primaryCptCode: string | null
  totalSpend: number
  totalReimbursement: number
  reimbursementBasis: ReimbursementBasis
  payorType: string | null
}

export interface Surgeon {
  name: string
  specialty: Specialty
  caseCount: number
  totalSpend: number
  totalReimbursement: number
  avgSpendPerCase: number
  avgReimbursementPerCase: number
  avgMarginPct: number | null
  pricedCaseCount: number
  pricedMargin: number
  contractedReimbursement: number
  estimatedReimbursement: number
  estimatedCaseCount: number
  contractedMarginPct: number | null
  commercialOrPrivatePayors: number
  totalPayors: number
  payorMixScore: number | null
  spendScore: number
  overallScore: number
  color: ScoreColor
  cptCodes: string[]
}

const COMMERCIAL_OR_PRIVATE = new Set(["commercial", "private"])

export function deriveSurgeons(input: {
  cases: CaseForDerivation[]
}): Surgeon[] {
  const groups = new Map<string, CaseForDerivation[]>()
  for (const c of input.cases) {
    if (!c.surgeonName) continue
    const existing = groups.get(c.surgeonName)
    if (existing) existing.push(c)
    else groups.set(c.surgeonName, [c])
  }

  const surgeons: Surgeon[] = []
  for (const [name, cases] of groups) {
    const caseCount = cases.length

    const cptSet = new Set<string>()
    const cptCodes: string[] = []
    for (const c of cases) {
      if (c.primaryCptCode && !cptSet.has(c.primaryCptCode)) {
        cptSet.add(c.primaryCptCode)
        cptCodes.push(c.primaryCptCode)
      }
    }

    const specialty = inferDominantSpecialty(cptCodes)

    let totalSpend = 0
    let totalReimbursement = 0
    for (const c of cases) {
      totalSpend += c.totalSpend
      totalReimbursement += c.totalReimbursement
    }

    const avgSpendPerCase = caseCount > 0 ? totalSpend / caseCount : 0
    const avgReimbursementPerCase =
      caseCount > 0 ? totalReimbursement / caseCount : 0
    const priced = pricedCaseMargin(cases)

    const payorTypes = new Set<string>()
    const commercialOrPrivate = new Set<string>()
    for (const c of cases) {
      if (!c.payorType) continue
      payorTypes.add(c.payorType)
      if (COMMERCIAL_OR_PRIVATE.has(c.payorType)) {
        commercialOrPrivate.add(c.payorType)
      }
    }
    const totalPayors = payorTypes.size
    const commercialOrPrivatePayors = commercialOrPrivate.size

    const scores = calculateSurgeonScores({
      commercialOrPrivatePayors,
      totalPayors,
      avgSpendPerCase,
    })

    surgeons.push({
      name,
      specialty,
      caseCount,
      totalSpend,
      totalReimbursement,
      avgSpendPerCase,
      avgReimbursementPerCase,
      avgMarginPct: surgeonMarginPct(priced.marginPct, priced.pricedCaseCount),
      pricedCaseCount: priced.pricedCaseCount,
      pricedMargin: priced.pricedMargin,
      contractedReimbursement: priced.split.contractedReimbursement,
      estimatedReimbursement: priced.split.estimatedReimbursement,
      estimatedCaseCount: priced.split.estimatedCaseCount,
      contractedMarginPct: surgeonMarginPct(
        priced.split.contractedMarginPct,
        priced.pricedCaseCount,
      ),
      commercialOrPrivatePayors,
      totalPayors,
      payorMixScore: scores.payorMixScore,
      spendScore: scores.spendScore,
      overallScore: scores.overallScore,
      color: scores.color,
      cptCodes,
    })
  }

  surgeons.sort((a, b) => {
    if (b.overallScore !== a.overallScore) {
      return b.overallScore - a.overallScore
    }
    return b.totalSpend - a.totalSpend
  })

  return surgeons
}

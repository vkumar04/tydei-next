import {
  CLAUSE_LIBRARY,
  type ClauseCategory,
  type ClauseDetectionRule,
} from "./clause-library"

export interface ClauseFinding {
  category: ClauseCategory
  found: boolean
  quote: string | null
  riskLevel: "low" | "medium" | "high"
  favorability: "facility" | "neutral" | "vendor"
  recommendedAction: string | null
}

export interface ClauseAnalysis {
  findings: ClauseFinding[]
  missingHighRiskCategories: ClauseCategory[]
  overallRiskScore: number
  summary: string
}

const QUOTE_CONTEXT_CHARS = 100

const RISK_WEIGHT: Record<"low" | "medium" | "high", number> = {
  low: 1,
  medium: 3,
  high: 5,
} as const

const MISSING_REQUIRED_WEIGHT = 5

function firstPatternMatch(
  pdfText: string,
  rule: ClauseDetectionRule,
): RegExpMatchArray | null {
  for (const pattern of rule.patterns) {
    const match = pdfText.match(pattern)
    if (match && match.index != null) {
      return match
    }
  }
  return null
}

function buildQuote(pdfText: string, match: RegExpMatchArray): string {
  const start = match.index ?? 0
  const end = start + match[0].length
  const windowStart = Math.max(0, start - QUOTE_CONTEXT_CHARS)
  const windowEnd = Math.min(pdfText.length, end + QUOTE_CONTEXT_CHARS)
  return pdfText.slice(windowStart, windowEnd).replace(/\s+/g, " ").trim()
}

function computeOverallRiskScore(
  findings: ClauseFinding[],
  missingHighRiskCategories: ClauseCategory[],
): number {
  let riskSum = 0
  for (const finding of findings) {
    if (finding.found && finding.favorability === "vendor") {
      riskSum += RISK_WEIGHT[finding.riskLevel]
    }
  }
  riskSum += missingHighRiskCategories.length * MISSING_REQUIRED_WEIGHT

  const maxPossible = CLAUSE_LIBRARY.length * RISK_WEIGHT.high
  if (maxPossible === 0) return 0

  const raw = (riskSum / maxPossible) * 10
  if (raw < 0) return 0
  if (raw > 10) return 10
  return Math.round(raw * 100) / 100
}

function buildSummary(
  findings: ClauseFinding[],
  missingHighRiskCategories: ClauseCategory[],
): string {
  const foundCount = findings.filter((f) => f.found).length
  const total = findings.length
  const highRiskFound = findings.filter(
    (f) => f.found && f.riskLevel === "high",
  ).length
  const missingCount = missingHighRiskCategories.length
  return `Found ${foundCount} of ${total} key clauses. ${highRiskFound} high-risk items. ${missingCount} missing required clauses.`
}

export function analyzePDFContract(pdfText: string): ClauseAnalysis {
  const findings: ClauseFinding[] = []
  const missingHighRiskCategories: ClauseCategory[] = []

  for (const rule of CLAUSE_LIBRARY) {
    const match = firstPatternMatch(pdfText, rule)
    if (match) {
      findings.push({
        category: rule.category,
        found: true,
        quote: buildQuote(pdfText, match),
        riskLevel: rule.defaultRiskLevel,
        favorability: rule.defaultFavorability,
        recommendedAction: rule.recommendedAction,
      })
    } else {
      findings.push({
        category: rule.category,
        found: false,
        quote: null,
        riskLevel: rule.defaultRiskLevel,
        favorability: rule.defaultFavorability,
        recommendedAction: null,
      })
      if (rule.requiredForRiskAnalysis) {
        missingHighRiskCategories.push(rule.category)
      }
    }
  }

  const overallRiskScore = computeOverallRiskScore(
    findings,
    missingHighRiskCategories,
  )
  const summary = buildSummary(findings, missingHighRiskCategories)

  return {
    findings,
    missingHighRiskCategories,
    overallRiskScore,
    summary,
  }
}

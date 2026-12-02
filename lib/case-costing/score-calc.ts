import { clamp0100 } from "@/lib/math/clamp"

export type ScoreColor = "green" | "amber" | "red"

export interface ScoreInput {
  commercialOrPrivatePayors: number
  totalPayors: number
  avgSpendPerCase: number
  bmiUnder40Pct?: number | null
  ageUnder65Pct?: number | null
  avgCaseTimeMinutes?: number | null
}

export interface SurgeonScoreResult {
  payorMixScore: number | null
  spendScore: number
  bmiScore: number
  ageScore: number
  timeScore: number
  overallScore: number
  color: ScoreColor
}

export function calculateSurgeonScores(input: ScoreInput): SurgeonScoreResult {
  const payorMixScore =
    input.totalPayors > 0
      ? (input.commercialOrPrivatePayors / input.totalPayors) * 100
      : null
  const bmiScore = clamp0100(input.bmiUnder40Pct ?? 80)
  const ageScore = clamp0100(input.ageUnder65Pct ?? 70)
  const spendScore = Math.max(0, 100 - input.avgSpendPerCase / 500)
  const timeScore =
    input.avgCaseTimeMinutes == null
      ? 0
      : Math.max(0, 100 - input.avgCaseTimeMinutes / 5)
  const components = [bmiScore, ageScore, spendScore, timeScore]
  if (payorMixScore !== null) components.push(payorMixScore)
  const overallScore = Math.round(
    components.reduce((sum, v) => sum + v, 0) / components.length,
  )
  let color: ScoreColor
  if (overallScore >= 75) color = "green"
  else if (overallScore >= 50) color = "amber"
  else color = "red"
  return {
    payorMixScore,
    bmiScore,
    ageScore,
    spendScore,
    timeScore,
    overallScore,
    color,
  }
}

export interface MarginInput {
  totalSpend: number
  totalReimbursement: number
}

export interface MarginResult {
  grossMargin: number
  marginPct: number
  trend: "UP" | "DOWN"
}

export function calculateMargin(input: MarginInput): MarginResult {
  const grossMargin = input.totalReimbursement - input.totalSpend
  const marginPct =
    input.totalReimbursement > 0
      ? (grossMargin / input.totalReimbursement) * 100
      : 0
  const trend: "UP" | "DOWN" = marginPct >= 30 ? "UP" : "DOWN"
  return { grossMargin, marginPct, trend }
}

export function defaultTierRebatePct(tierNumber: number): number {
  if (tierNumber < 0) return 0
  return Math.min(tierNumber, 10) * 2
}

export function specialtyPaymentMultiplier(
  specialty: "orthopedic" | "spine" | "cardiac" | "general" | string,
): number {
  if (specialty === "cardiac") return 1.2
  if (specialty === "spine") return 1.3
  return 1.35
}

export function cmiAdjustedSpend(
  rawAvgSpend: number,
  caseMixIndex: number,
): number {
  if (caseMixIndex <= 0) return rawAvgSpend
  return rawAvgSpend / caseMixIndex
}

export function peerVariancePct(
  surgeonAvg: number,
  peerAvg: number,
): number {
  if (peerAvg <= 0) return 0
  return ((surgeonAvg - peerAvg) / peerAvg) * 100
}

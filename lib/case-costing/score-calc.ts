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
  bmiScore: number | null
  ageScore: number | null
  timeScore: number | null
  overallScore: number
  color: ScoreColor
}

export const SURGEON_SCORE_PAYOR_MIX_MEANING =
  "payor mix is the share of the payor classes seen on the surgeon's cases that are commercial or private, not a share of cases or dollars"

export function surgeonScoreInputsNote(hasPayorMix: boolean): string {
  const used = hasPayorMix
    ? "the average of spend per case (100 − average spend ÷ $500) and payor mix"
    : "spend per case only (100 − average spend ÷ $500); no payor data"
  const meaning = hasPayorMix ? `; ${SURGEON_SCORE_PAYOR_MIX_MEANING}` : ""
  return `Score is ${used}${meaning}. BMI, age and OR time are left out: there is no data for them.`
}

function present(value: number | null | undefined): value is number {
  return value !== null && value !== undefined && Number.isFinite(value)
}

export function calculateSurgeonScores(input: ScoreInput): SurgeonScoreResult {
  const payorMixScore =
    input.totalPayors > 0
      ? (input.commercialOrPrivatePayors / input.totalPayors) * 100
      : null
  const bmiScore = present(input.bmiUnder40Pct) ? clamp0100(input.bmiUnder40Pct) : null
  const ageScore = present(input.ageUnder65Pct) ? clamp0100(input.ageUnder65Pct) : null
  const spendScore = Math.max(0, 100 - input.avgSpendPerCase / 500)
  const timeScore = present(input.avgCaseTimeMinutes)
    ? Math.max(0, 100 - input.avgCaseTimeMinutes / 5)
    : null
  const components = [spendScore, payorMixScore, bmiScore, ageScore, timeScore].filter(
    (v): v is number => v !== null,
  )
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

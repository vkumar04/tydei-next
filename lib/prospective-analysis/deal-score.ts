import { z } from "zod"

export const DEAL_SCORE_WEIGHTS = {
  marginVsTarget: 35,
  priceVsBenchmark: 25,
  rebateCompetitiveness: 15,
  shareAskRealism: 10,
  dataConfidence: 15,
} as const

export type DealScoreComponentKey = keyof typeof DEAL_SCORE_WEIGHTS

const COMPONENT_KEYS = [
  "marginVsTarget",
  "priceVsBenchmark",
  "rebateCompetitiveness",
  "shareAskRealism",
  "dataConfidence",
] as const satisfies readonly DealScoreComponentKey[]

export const dealScoreComponentSchema = z.object({
  key: z.enum(COMPONENT_KEYS),
  label: z.string(),
  points: z.number(),
  max: z.number(),
  detail: z.string(),
})

export const dealScoreComponentsSchema = z.array(dealScoreComponentSchema)

export type DealScoreComponent = z.infer<typeof dealScoreComponentSchema>

export interface DealScoreConstructInput {
  targetUnitPrice: number
  annualVolume: number
  rebatePercent: number
  benchmarkMedian: number | null
}

export interface DealScoreInput {
  recommendedGrossMargin: number | null
  targetGrossMargin: number
  floorGrossMargin: number
  internalCostProvided: boolean
  constructs: DealScoreConstructInput[]
  currentShareFraction: number | null
  targetShareFraction: number | null
  actualsPresent: boolean
}

export interface DealScoreBreakdown {
  overall: number
  components: DealScoreComponent[]
  marginAssumed: boolean
}

const round1 = (n: number) => Math.round(n * 10) / 10

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n))

const pct1 = (fraction: number) => `${(fraction * 100).toFixed(1)}%`

function legacyMarginAnchor(
  margin: number | null,
  target: number,
  floor: number,
): number {
  if (margin == null) return 20
  if (margin >= target) return Math.min(100, 80 + (margin - target) * 100)
  const span = target - floor
  if (span <= 0) return 80
  return 50 + 30 * ((margin - floor) / span)
}

function marginComponent(input: DealScoreInput): DealScoreComponent {
  const max = DEAL_SCORE_WEIGHTS.marginVsTarget
  const anchor = legacyMarginAnchor(
    input.recommendedGrossMargin,
    input.targetGrossMargin,
    input.floorGrossMargin,
  )
  const points = round1((clamp(anchor, 0, 100) / 100) * max)
  const assumedNote = input.internalCostProvided
    ? ""
    : " — margin ASSUMED at 55% GM (no internal cost entered)"
  const detail =
    input.recommendedGrossMargin == null
      ? "No scenario clears the floor margin."
      : `Recommended margin ${pct1(input.recommendedGrossMargin)} vs ${pct1(input.targetGrossMargin)} target${assumedNote}.`
  return { key: "marginVsTarget", label: "Margin vs target", points, max, detail }
}

function priceComponent(input: DealScoreInput): DealScoreComponent {
  const max = DEAL_SCORE_WEIGHTS.priceVsBenchmark
  const rated = input.constructs.filter(
    (c) =>
      c.benchmarkMedian != null &&
      c.benchmarkMedian > 0 &&
      c.targetUnitPrice > 0 &&
      c.annualVolume > 0,
  )
  if (rated.length === 0) {
    return {
      key: "priceVsBenchmark",
      label: "Price vs benchmark",
      points: round1(max / 2),
      max,
      detail:
        "No picked benchmarks resolve — neutral half credit. Add products from your uploaded benchmark list to score price position.",
    }
  }
  let weightSum = 0
  let weightedDiscount = 0
  for (const c of rated) {
    const median = c.benchmarkMedian
    if (median == null || median <= 0) continue
    const w = c.targetUnitPrice * c.annualVolume
    weightSum += w
    weightedDiscount += w * ((median - c.targetUnitPrice) / median)
  }
  const discount = weightSum > 0 ? weightedDiscount / weightSum : 0
  const points = round1(clamp(max / 2 + discount * 100 * (max / 20), 0, max))
  const dir = discount >= 0 ? "cheaper than" : "above"
  return {
    key: "priceVsBenchmark",
    label: "Price vs benchmark",
    points,
    max,
    detail: `Target pricing ${pct1(Math.abs(discount))} ${dir} the benchmark median (spend-weighted, ${rated.length} benchmarked product${rated.length === 1 ? "" : "s"}).`,
  }
}

const REBATE_BAND_MIN = 2
const REBATE_BAND_MAX = 5
const REBATE_OVER_TAPER = 2

function rebateComponent(input: DealScoreInput): DealScoreComponent {
  const max = DEAL_SCORE_WEIGHTS.rebateCompetitiveness
  const valid = input.constructs.filter((c) => c.annualVolume > 0)
  let weightSum = 0
  let weighted = 0
  for (const c of valid) {
    const w =
      c.targetUnitPrice > 0 ? c.targetUnitPrice * c.annualVolume : c.annualVolume
    weightSum += w
    weighted += w * c.rebatePercent
  }
  const rebate = weightSum > 0 ? weighted / weightSum : 0

  let points: number
  let verdict: string
  if (rebate < REBATE_BAND_MIN) {
    points = round1(max * (rebate / REBATE_BAND_MIN))
    verdict = `below the ${REBATE_BAND_MIN}–${REBATE_BAND_MAX}% healthy band — a thin rebate weakens the facility pitch`
  } else if (rebate <= REBATE_BAND_MAX) {
    points = max
    verdict = `inside the ${REBATE_BAND_MIN}–${REBATE_BAND_MAX}% healthy band`
  } else {
    points = round1(
      clamp(max - (rebate - REBATE_BAND_MAX) * REBATE_OVER_TAPER, 0, max),
    )
    verdict = `above the ${REBATE_BAND_MIN}–${REBATE_BAND_MAX}% healthy band — rich rebates erode your margin`
  }
  return {
    key: "rebateCompetitiveness",
    label: "Rebate competitiveness",
    points,
    max,
    detail: `Blended rebate ${rebate.toFixed(1)}% — ${verdict}.`,
  }
}

const SHARE_GAP_FULL_PTS = 10
const SHARE_GAP_ZERO_PTS = 25

function shareComponent(input: DealScoreInput): DealScoreComponent {
  const max = DEAL_SCORE_WEIGHTS.shareAskRealism
  if (input.currentShareFraction == null || input.targetShareFraction == null) {
    return {
      key: "shareAskRealism",
      label: "Share-ask realism",
      points: round1(max / 2),
      max,
      detail:
        "Current / target share not provided — neutral half credit. Enter both to score how realistic the share ask is.",
    }
  }
  const gapPts =
    (input.targetShareFraction - input.currentShareFraction) * 100
  let points: number
  if (gapPts <= SHARE_GAP_FULL_PTS) {
    points = max
  } else if (gapPts >= SHARE_GAP_ZERO_PTS) {
    points = 0
  } else {
    points = round1(
      (max * (SHARE_GAP_ZERO_PTS - gapPts)) /
        (SHARE_GAP_ZERO_PTS - SHARE_GAP_FULL_PTS),
    )
  }
  const detail =
    gapPts <= 0
      ? `Target share at or below current — no share ask to defend.`
      : `Asking for +${gapPts.toFixed(1)}pts of share (realistic ≤${SHARE_GAP_FULL_PTS}pts; ≥${SHARE_GAP_ZERO_PTS}pts scores 0).`
  return { key: "shareAskRealism", label: "Share-ask realism", points, max, detail }
}

function confidenceComponent(input: DealScoreInput): DealScoreComponent {
  const max = DEAL_SCORE_WEIGHTS.dataConfidence
  const hasBenchmark = input.constructs.some(
    (c) => c.benchmarkMedian != null && c.benchmarkMedian > 0,
  )
  const signals: { label: string; present: boolean }[] = [
    { label: "internal cost", present: input.internalCostProvided },
    { label: "benchmarks", present: hasBenchmark },
    { label: "facility actuals", present: input.actualsPresent },
    { label: "current share", present: input.currentShareFraction != null },
  ]
  const present = signals.filter((s) => s.present)
  const missing = signals.filter((s) => !s.present)
  const points = round1((max * present.length) / signals.length)
  const detail =
    present.length === signals.length
      ? "All inputs are real: internal cost, benchmarks, facility actuals, current share."
      : `${present.length} of ${signals.length} real inputs${present.length > 0 ? ` (${present.map((s) => s.label).join(", ")})` : ""} — missing ${missing.map((s) => s.label).join(", ")}.`
  return { key: "dataConfidence", label: "Data confidence", points, max, detail }
}

export function computeDealScore(input: DealScoreInput): DealScoreBreakdown {
  const components: DealScoreComponent[] = [
    marginComponent(input),
    priceComponent(input),
    rebateComponent(input),
    shareComponent(input),
    confidenceComponent(input),
  ]
  const overall = clamp(
    Math.round(components.reduce((s, c) => s + c.points, 0)),
    0,
    100,
  )
  return {
    overall,
    components,
    marginAssumed: !input.internalCostProvided,
  }
}

export function recommendationForDealScore(
  score: number,
): "strong_accept" | "accept" | "negotiate" | "reject" {
  if (score >= 80) return "strong_accept"
  if (score >= 65) return "accept"
  if (score < 40) return "reject"
  return "negotiate"
}

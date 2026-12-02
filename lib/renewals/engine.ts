export type RenewalStatus = "critical" | "warning" | "upcoming" | "ok"

export function classifyRenewalStatus(daysUntilExpiration: number): RenewalStatus {
  if (daysUntilExpiration <= 30) return "critical"
  if (daysUntilExpiration <= 90) return "warning"
  if (daysUntilExpiration <= 180) return "upcoming"
  return "ok"
}

export interface PerformanceHistoryRow {
  year: number
  spend: number
  rebate: number
  compliance: number | null
}

export interface NegotiationPointsInput {
  commitmentMet: number
  currentMarketShare: number | null
  marketShareCommitment: number | null
  currentTier: number
  maxTier: number
}

export function generateNegotiationPoints(input: NegotiationPointsInput): string[] {
  const {
    commitmentMet,
    currentMarketShare,
    marketShareCommitment,
    currentTier,
    maxTier,
  } = input

  const points: string[] = []

  if (commitmentMet >= 100) {
    points.push("Strong performance — leverage for better rates")
  }

  if (
    currentMarketShare !== null &&
    marketShareCommitment !== null &&
    currentMarketShare >= marketShareCommitment
  ) {
    points.push("Market share exceeded — negotiate tier advancement")
  }

  if (currentTier < maxTier) {
    points.push(`Advance from Tier ${currentTier} to Tier ${maxTier}`)
  }

  points.push("Review pricing on top 10 SKUs vs market rates")
  points.push("Consider multi-year agreement for rate lock")

  return points
}

export interface RenewalTask {
  id: string
  key: string
  task: string
  completed: boolean
}

export const RENEWAL_TASK_KEYS = [
  "review-performance",
  "analyze-market-pricing",
  "prepare-negotiation-strategy",
  "draft-renewal-terms",
  "schedule-renewal-meeting",
] as const

export type RenewalTaskKey = (typeof RENEWAL_TASK_KEYS)[number]

export function generateRenewalTasks(commitmentMet: number): RenewalTask[] {
  return [
    {
      id: "task-1",
      key: "review-performance",
      task: "Review current performance data",
      completed: commitmentMet >= 80,
    },
    {
      id: "task-2",
      key: "analyze-market-pricing",
      task: "Analyze market pricing trends",
      completed: commitmentMet >= 90,
    },
    {
      id: "task-3",
      key: "prepare-negotiation-strategy",
      task: "Prepare negotiation strategy",
      completed: false,
    },
    {
      id: "task-4",
      key: "draft-renewal-terms",
      task: "Draft renewal terms",
      completed: false,
    },
    {
      id: "task-5",
      key: "schedule-renewal-meeting",
      task: "Schedule renewal meeting",
      completed: false,
    },
  ]
}

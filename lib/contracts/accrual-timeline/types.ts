import type { Prisma } from "@/lib/generated/prisma/client"
import type {
  buildMonthlyAccruals,
  MonthlySpend,
  MultiTermTimelineRow,
  TermAccrualConfig,
} from "@/lib/contracts/accrual"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import type { MarketShareDisplayData } from "./market-share-display"
import type {
  ClosedPeriodTermSpend,
  OpenPeriodTermProjection,
  TermTierPeriod,
} from "@/lib/contracts/open-period-payable"

export type AccrualContract = Prisma.ContractGetPayload<{
  include: {
    terms: { include: { tiers: true } }
    productCategory: { select: { name: true } }
  }
}> & { contractFacilities?: { facilityId: string }[] }

export type OverlayRebateRow = Prisma.RebateGetPayload<{
  select: { rebateEarned: true; payPeriodEnd: true; notes: true }
}>

export type PerTermResult = {
  termIndex: number
  series: MonthlySpend[]
  rows: ReturnType<typeof buildMonthlyAccruals>
  config: TermAccrualConfig
  spendInRange?: (from: Date, to: Date) => number
  paidSpendInRange?: (from: Date, to: Date) => number
  latestSpendInRange?: (from: Date, to: Date) => Date | null
  projectedByMonth?: Map<string, number>
  openPeriod?: OpenPeriodTermProjection
  lastClosedPeriod?: ClosedPeriodTermSpend
  closedTierPeriods?: TermTierPeriod[]
}

export type InProgressVolumeByTermMonth = Map<
  string,
  Map<string, { accrued: number; tierAchieved: number; rebatePercent: number }>
>

export type VolumeDisplayByTermMonth = Map<
  string,
  Map<
    string,
    {
      tierAchieved: number
      rebatePercent: number
      rebateType: string | null
      rebateValue: number
    }
  >
>

export type TimelineRowWithVolume = MultiTermTimelineRow & {
  volume: number
  achievedRebateType: string | null
  achievedRebateValue: number
  isPeriodSubtotal?: boolean
  marketSharePercent: number | null
  growthBaselineApplied: number
  projectedAmount: number
}

export type AssembleRowsContext = {
  contract: AccrualContract
  termsWithTiers: AccrualContract["terms"]
  VOLUME_WALK_TERM_TYPES: ReadonlySet<string>
  termConfigs: TermAccrualConfig[]
  method: RebateMethodName
  monthsTimeline: string[]
  unionSpendByMonth: Map<string, number>
  perTermResults: PerTermResult[]
  volumeByMonth: Map<string, number>
  inProgressVolumeByTermMonth: InProgressVolumeByTermMonth
  volumeDisplayByTermMonth: VolumeDisplayByTermMonth
  overlayRebateRows: OverlayRebateRow[]
  marketShareDisplay: MarketShareDisplayData | null
  isVolumeRebate: boolean
  asOf?: Date
}

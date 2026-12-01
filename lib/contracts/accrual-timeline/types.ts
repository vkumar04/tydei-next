/**
 * Shared types for the accrual-timeline builder package.
 *
 * Extracted from `lib/actions/contracts/accrual.ts` (2026-08-05 large-file
 * decomposition). The builder receives an ALREADY-AUTHORIZED contract row —
 * ownership scoping (`contractOwnershipWhere` / vendorId) stays in the
 * "use server" action file, which is the surface the auth-scope scanner
 * covers.
 */
import type { Prisma } from "@/lib/generated/prisma/client"
import type {
  buildMonthlyAccruals,
  MonthlySpend,
  MultiTermTimelineRow,
  TermAccrualConfig,
} from "@/lib/contracts/accrual"
import type { RebateMethodName } from "@/lib/rebates/calculate"
import type { MarketShareDisplayData } from "./market-share-display"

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
  projectedByMonth?: Map<string, number>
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
}

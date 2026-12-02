import { prisma } from "@/lib/db"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import {
  accrualSpendWhere,
  excludeCarvedOutSpend,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import { buildCategoryWhereClause } from "@/lib/contracts/cog-category-filter"
import { buildAccrualWindows } from "@/lib/contracts/recompute/accrual-windows"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { buildTermConfigs } from "@/lib/contracts/accrual-timeline/term-configs"
import { headlineProjection } from "@/lib/contracts/headline-projection"
import {
  openPeriodTierStep,
  type ClosedPeriodTermSpend,
  type OpenPeriodTermProjection,
  type OpenPeriodTierStep,
} from "@/lib/contracts/open-period-payable"

export interface ContractOpenPeriodProjection {
  projected: number
  headline: number | null
  terms: OpenPeriodTermProjection[]
  lastClosed?: ClosedPeriodTermSpend[]
}

export async function loadContractOpenPeriodProjection(
  contract: AccrualContract,
  callerFacilityId: string | null,
  asOf: Date = new Date(),
): Promise<ContractOpenPeriodProjection> {
  const timeline = await buildAccrualTimelineForContract(contract, callerFacilityId, { asOf })
  return {
    projected: timeline.totals.projected,
    headline: headlineProjection(contract, timeline.totals.projected, asOf),
    terms: timeline.openPeriods,
    lastClosed: timeline.lastClosedPeriods,
  }
}

export function openPeriodTermState(
  projection: ContractOpenPeriodProjection,
  termId: string,
): OpenPeriodTermProjection | null {
  return projection.terms.find((t) => t.termId === termId) ?? null
}

export function openPeriodTermFor<T extends { id: string }>(
  terms: readonly T[],
  openPeriods: readonly Pick<OpenPeriodTermProjection, "termId">[],
  accept: (term: T) => boolean = () => true,
): T | null {
  const open = new Set(openPeriods.map((p) => p.termId))
  return terms.find((t) => accept(t) && open.has(t.id)) ?? null
}

export function openPeriodStepForTerm(
  term: AccrualContract["terms"][number],
  state: OpenPeriodTermProjection,
): OpenPeriodTierStep {
  const [config] = buildTermConfigs([term])
  return openPeriodTierStep(state, config!.tiers, config!.method)
}

export interface TermOpenWindowSpend {
  qualifying: number
  paying: number
  open: boolean
}

export async function loadTermOpenWindowSpend(input: {
  contract: Pick<AccrualContract, "id" | "effectiveDate" | "expirationDate">
  term: Pick<
    AccrualContract["terms"][number],
    "effectiveStart" | "effectiveEnd" | "evaluationPeriod" | "appliesTo" | "categories"
  >
  facilityIds: readonly string[]
  cogCategoryUniverse: readonly string[]
  carveOutExclusion: CarveOutSpendExclusion | null
  asOf?: Date
}): Promise<TermOpenWindowSpend> {
  const asOf = input.asOf ?? new Date()
  const grid = buildAccrualWindows({
    contractEffectiveDate: input.contract.effectiveDate,
    contractExpirationDate: input.contract.expirationDate,
    effectiveStart: input.term.effectiveStart,
    effectiveEnd: input.term.effectiveEnd,
    evaluationPeriod: input.term.evaluationPeriod,
    asOf,
  })
  const window = grid?.openTail
  if (!grid || !window) return { qualifying: 0, paying: 0, open: false }
  if (input.facilityIds.length === 0) return { qualifying: 0, paying: 0, open: true }
  const rows = await prisma.cOGRecord.findMany({
    where: {
      ...cogFacilityWhere(input.facilityIds),
      ...accrualSpendWhere(input.contract.id),
      transactionDate: {
        gte: new Date(Math.max(window.periodStart.getTime(), grid.start.getTime())),
        lte: new Date(Math.min(window.periodEnd.getTime(), asOf.getTime())),
      },
      ...buildCategoryWhereClause(input.term, input.cogCategoryUniverse),
    },
    select: { transactionDate: true, extendedPrice: true, vendorItemNo: true },
  })
  const sum = (list: readonly { extendedPrice: unknown }[]) =>
    list.reduce((s, r) => s + Number(r.extendedPrice ?? 0), 0)
  return {
    qualifying: sum(rows),
    paying: sum(excludeCarvedOutSpend(rows, input.carveOutExclusion)),
    open: true,
  }
}

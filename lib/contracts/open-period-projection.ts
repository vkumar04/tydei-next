import { prisma } from "@/lib/db"
import { buildAccrualTimelineForContract } from "@/lib/contracts/accrual-timeline/build-timeline"
import {
  effectiveSpendBasis,
  excludeCarvedOutSpend,
  spendBasisWhere,
  type CarveOutSpendExclusion,
  type SpendBasis,
} from "@/lib/contracts/accrual-spend-filter"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { cogFacilityWhere } from "@/lib/contracts/contract-facility-scope"
import {
  buildCategoryWhereClause,
  categoryNamesWhereClause,
  thresholdTermCategoryNames,
} from "@/lib/contracts/cog-category-filter"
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
  spendBasis: SpendBasis = "accrual",
): Promise<ContractOpenPeriodProjection> {
  const timeline = await buildAccrualTimelineForContract(contract, callerFacilityId, {
    asOf,
    spendBasis: effectiveSpendBasis(spendBasis, callerFacilityId),
  })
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
  quantity: number
  latestSpendDate: string | null
  periodStart: string | null
  periodEnd: string | null
  coverage: number
  open: boolean
}

const CLOSED_TERM_WINDOW: TermOpenWindowSpend = {
  qualifying: 0,
  paying: 0,
  quantity: 0,
  latestSpendDate: null,
  periodStart: null,
  periodEnd: null,
  coverage: 1,
  open: false,
}

export async function loadTermOpenWindowSpend(input: {
  contract: Pick<
    AccrualContract,
    "id" | "effectiveDate" | "expirationDate" | "vendorId" | "additionalVendorIds"
  >
  term: Pick<
    AccrualContract["terms"][number],
    "effectiveStart" | "effectiveEnd" | "evaluationPeriod" | "appliesTo" | "categories"
  >
  facilityIds: readonly string[]
  cogCategoryUniverse: readonly string[]
  carveOutExclusion: CarveOutSpendExclusion | null
  thresholdContractCategoryName?: string | null
  asOf?: Date
  callerFacilityId: string | null
  spendBasis?: SpendBasis
}): Promise<TermOpenWindowSpend> {
  const spendBasis = effectiveSpendBasis(input.spendBasis ?? "accrual", input.callerFacilityId)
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
  if (!grid || !window) return CLOSED_TERM_WINDOW
  const start = new Date(Math.max(window.periodStart.getTime(), grid.start.getTime()))
  const shape = {
    periodStart: start.toISOString(),
    periodEnd: window.periodEnd.toISOString(),
    coverage: window.coverage,
    open: true,
  }
  if (input.facilityIds.length === 0) {
    return { qualifying: 0, paying: 0, quantity: 0, latestSpendDate: null, ...shape }
  }
  const where = {
    ...cogFacilityWhere(input.facilityIds),
    ...spendBasisWhere(spendBasis, {
      id: input.contract.id,
      vendorIds: contractVendorIds(input.contract),
    }),
    transactionDate: {
      gte: start,
      lte: new Date(Math.min(window.periodEnd.getTime(), asOf.getTime())),
    },
    ...(input.thresholdContractCategoryName === undefined
      ? buildCategoryWhereClause(input.term, input.cogCategoryUniverse)
      : categoryNamesWhereClause(
          thresholdTermCategoryNames(input.term, input.thresholdContractCategoryName),
          input.cogCategoryUniverse,
        )),
  }
  if (!input.carveOutExclusion) {
    const agg = await prisma.cOGRecord.aggregate({
      where,
      _sum: { extendedPrice: true, quantity: true },
      _max: { transactionDate: true },
    })
    const qualifying = Number(agg._sum.extendedPrice ?? 0)
    return {
      qualifying,
      paying: qualifying,
      quantity: Number(agg._sum.quantity ?? 0),
      latestSpendDate: agg._max.transactionDate ? agg._max.transactionDate.toISOString() : null,
      ...shape,
    }
  }
  const rows = await prisma.cOGRecord.findMany({
    where,
    select: { transactionDate: true, extendedPrice: true, quantity: true, vendorItemNo: true },
  })
  const paid = excludeCarvedOutSpend(rows, input.carveOutExclusion)
  const sum = (list: readonly { extendedPrice: unknown }[]) =>
    list.reduce((s, r) => s + Number(r.extendedPrice ?? 0), 0)
  const latest = rows.reduce((m, r) => Math.max(m, r.transactionDate.getTime()), -Infinity)
  return {
    qualifying: sum(rows),
    paying: sum(paid),
    quantity: paid.reduce((s, r) => s + Number(r.quantity ?? 0), 0),
    latestSpendDate: Number.isFinite(latest) ? new Date(latest).toISOString() : null,
    ...shape,
  }
}

import { vi } from "vitest"
import type * as OpenPeriodProjection from "@/lib/contracts/open-period-projection"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import type { OpenPeriodTermProjection } from "@/lib/contracts/open-period-payable"
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { paidShare } from "@/lib/contracts/accrual"

type SpendContract = { id: string; vendorId: string | null; additionalVendorIds?: string[] | null }
type SpendSource = (contract: SpendContract) => number

let source: SpendSource = () => 0
let payingSource: SpendSource | null = null
let closedContractIds = new Set<string>()
let failingContractIds = new Set<string>()
let periodStart = "2026-01-01T00:00:00.000Z"
let periodEnd = "2026-12-31T23:59:59.999Z"
let latestSpendDate: string | null | undefined = undefined

export function setOpenPeriodSpend(fn: SpendSource): void {
  source = fn
  payingSource = null
  closedContractIds = new Set()
  failingContractIds = new Set()
  periodStart = "2026-01-01T00:00:00.000Z"
  periodEnd = "2026-12-31T23:59:59.999Z"
  latestSpendDate = undefined
}

export function setOpenPeriodFailure(contractIds: readonly string[]): void {
  failingContractIds = new Set(contractIds)
}

export function setOpenPeriodPaying(fn: SpendSource): void {
  payingSource = fn
}

export function setNoOpenPeriod(contractIds: readonly string[]): void {
  closedContractIds = new Set(contractIds)
}

export function setOpenPeriodStart(iso: string): void {
  periodStart = iso
}

export function setOpenPeriodEnd(iso: string): void {
  periodEnd = iso
}

export function setOpenPeriodLatestSpendDate(iso: string | null): void {
  latestSpendDate = iso
}

export async function fakeOpenPeriodProjectionModule(): Promise<typeof OpenPeriodProjection> {
  const actual = await vi.importActual<typeof OpenPeriodProjection>(
    "@/lib/contracts/open-period-projection",
  )
  return {
    ...actual,
    loadContractOpenPeriodProjection: async (
      contract: AccrualContract,
      _callerFacilityId: string | null,
      asOf: Date = new Date(),
    ) => {
      if (failingContractIds.has(contract.id)) {
        throw new Error(`projection failed for ${contract.id}`)
      }
      const spend = source(contract)
      const paying = payingSource ? payingSource(contract) : spend
      const closed = closedContractIds.has(contract.id)
      const terms: OpenPeriodTermProjection[] = contract.terms
        .filter((t) => !closed && !closedContractIds.has(t.id) && hasSpendDollarTierLadder(t))
        .map((t) => {
          const base: OpenPeriodTermProjection = {
            termId: t.id,
            periodStart,
            periodEnd,
            qualifyingSpend: spend,
            payingSpend: paying,
            tierSpend: spend,
            share: paidShare(spend, paying),
            tierAchieved: 0,
            rebatePercent: 0,
            projected: 0,
            latestSpendDate: latestSpendDate === undefined ? asOf.toISOString() : latestSpendDate,
          }
          const step = actual.openPeriodStepForTerm(t, base)
          return { ...base, tierAchieved: step.currentTier, projected: step.currentPayable }
        })
      const projected = terms.reduce((s, t) => s + t.projected, 0)
      return { projected, headline: projected > 0 ? projected : null, terms }
    },
    loadTermOpenWindowSpend: async (input) => {
      const contract = input.contract as unknown as SpendContract
      const window = {
        quantity: 0,
        latestSpendDate: latestSpendDate === undefined ? (input.asOf ?? new Date()).toISOString() : latestSpendDate,
        periodStart,
        periodEnd,
        coverage: 1,
      }
      if (closedContractIds.has(contract.id)) {
        return { ...window, qualifying: 0, paying: 0, open: false }
      }
      const spend = source(contract)
      return { ...window, qualifying: spend, paying: payingSource ? payingSource(contract) : spend, open: true }
    },
  }
}

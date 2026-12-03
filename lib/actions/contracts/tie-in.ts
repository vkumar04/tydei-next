"use server"

import { primaryContractOwnershipWhereVendor } from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import { getTrailing12MonthWindow } from "@/lib/dates/trailing-window"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"
import {
  evaluateAllOrNothing,
  evaluateProportional,
  type TieInMember,
  type MemberPerformance,
} from "@/lib/contracts/tie-in"
import type { AmortizationEntry } from "@/lib/rebates/engine/types"
import {
  contractOwnershipWhere,
  contractsOwnedByFacility,
} from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import {
  cogFacilityWhere,
  contractAccrualFacilityIds,
  contractParticipatingFacilityIds,
} from "@/lib/contracts/contract-facility-scope"
import { sumRebateAppliedToCapital } from "@/lib/contracts/rebate-capital-filter"
import { selectMinAnnualPurchase } from "@/lib/contracts/min-annual-selection"
import type { CollectedRebateLike } from "@/lib/contracts/rebate-collected-filter"
import {
  normalizeCapitalLineItems,
  sumCapitalCost,
  sumFinancedPrincipal,
  sumInitialSales,
} from "@/lib/contracts/capital-line-items"
import {
  addMonths,
  aggregatePerItemSchedules,
  bucketCollectionsByPeriod,
  monthsPerPeriod,
  toCadence,
} from "@/lib/contracts/capital-schedule-aggregate"
import { emptyCapitalScheduleResult } from "@/lib/contracts/capital-schedule-types"
import { customScheduleCadence } from "@/lib/contracts/custom-capital-schedule"
import type {
  ContractCapitalProjection,
  ContractCapitalScheduleResult,
  ContractCapitalScheduleRow,
} from "@/lib/contracts/capital-schedule-types"

export async function getContractTieInBundle(contractId: string) {
  const { facility } = await requireFacility()

  const bundle = await prisma.tieInBundle.findFirst({
    where: {
      primaryContractId: contractId,
      primaryContract: { is: contractsOwnedByFacility(facility.id) },
    },
    include: {
      primaryContract: { select: { id: true, name: true, vendorId: true } },
      members: {
        include: {
          contract: {
            include: {
              vendor: { select: { id: true, name: true } },
              contractFacilities: { select: { facilityId: true } },
              terms: {
                include: { tiers: { orderBy: { tierNumber: "asc" } } },
                orderBy: { createdAt: "asc" },
              },
            },
          },
        },
      },
    },
  })

  if (!bundle) {
    return serialize({ bundle: null })
  }

  const perf: MemberPerformance[] = []
  for (const m of bundle.members) {
    if (!m.contract || !m.contractId) continue
    const cogAgg = await prisma.cOGRecord.aggregate({
      where: {
        ...cogFacilityWhere(contractAccrualFacilityIds(m.contract, facility.id)),
        vendorId: m.contract.vendorId,
      },
      _sum: { extendedPrice: true },
    })
    const spend = Number(cogAgg._sum.extendedPrice ?? 0)
    let rebate = 0
    if (spend > 0) {
      for (const term of m.contract.terms) {
        if (term.tiers.length === 0) continue
        rebate += computeRebateFromPrismaTiers(spend, term.tiers, {
          method: term.rebateMethod ?? "cumulative",
        }).rebateEarned
      }
    }
    perf.push({
      contractId: m.contractId,
      currentSpend: spend,
      currentRebate: rebate,
    })
  }

  const members: TieInMember[] = bundle.members
    .filter((m): m is typeof m & { contractId: string } => m.contractId !== null)
    .map((m) => ({
      contractId: m.contractId,
      weightPercent: Number(m.weightPercent),
      minimumSpend: m.minimumSpend != null ? Number(m.minimumSpend) : null,
    }))

  const bonusMultiplier =
    bundle.bonusMultiplier != null ? Number(bundle.bonusMultiplier) : undefined

  const evaluation =
    bundle.complianceMode === "proportional"
      ? evaluateProportional(members, perf)
      : evaluateAllOrNothing(members, perf, { bonusMultiplier })

  const memberRows = bundle.members
    .filter((m): m is typeof m & { contract: NonNullable<typeof m.contract> } => m.contract !== null)
    .map((m) => {
      const p = perf.find((p) => p.contractId === m.contractId)
      return {
        contractId: m.contractId,
        contractName: m.contract.name,
        vendorName: m.contract.vendor.name,
        weightPercent: Number(m.weightPercent),
        minimumSpend: m.minimumSpend != null ? Number(m.minimumSpend) : null,
        currentSpend: p?.currentSpend ?? 0,
        currentRebate: p?.currentRebate ?? 0,
        compliantSoFar:
          m.minimumSpend == null
            ? true
            : (p?.currentSpend ?? 0) >= Number(m.minimumSpend),
      }
    })

  return serialize({
    bundle: {
      id: bundle.id,
      complianceMode: bundle.complianceMode,
      bonusMultiplier: bundle.bonusMultiplier != null ? Number(bundle.bonusMultiplier) : null,
      members: memberRows,
      evaluation,
    },
  })
}

export type {
  ContractCapitalScheduleRow,
  ContractCapitalScheduleResult,
} from "@/lib/contracts/capital-schedule-types"

export async function getContractCapitalSchedule(
  contractId: string,
): Promise<ContractCapitalScheduleResult> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: {
      id: true,
      contractType: true,
      vendorId: true,
      effectiveDate: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      amortizationShape: true,
      performancePeriod: true,
      rebatePayPeriod: true,
      amortizationRows: {
        orderBy: { periodNumber: "asc" },
      },
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      name: true,
      totalValue: true,
      payments: { select: { paymentAmount: true } },
      creditEntries: { select: { creditAmount: true } },
      rebates: {
        select: {
          collectionDate: true,
          rebateCollected: true,
        },
      },
      terms: {
        select: {
          termType: true,
          minimumPurchaseCommitment: true,
          spendBaseline: true,
          rebateMethod: true,
          tiers: {
            select: {
              tierNumber: true,
              spendMin: true,
              spendMax: true,
              rebateValue: true,
              rebateType: true,
            },
            orderBy: { tierNumber: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  })

  const empty = emptyCapitalScheduleResult(contract?.contractType ?? "usage")

  if (!contract) return empty

  const paymentsAppliedToCapital =
    (contract.payments ?? []).reduce((s, p) => s + Number(p.paymentAmount), 0) +
    (contract.creditEntries ?? []).reduce((s, c) => s + Number(c.creditAmount), 0)

  const lineItems = normalizeCapitalLineItems(contract)
  if (lineItems.length === 0) {
    const capitalCost =
      contract.contractType === "capital" ? Number(contract.totalValue) : 0
    if (!(capitalCost > 0)) return empty
    const rebateAppliedToCapital = sumRebateAppliedToCapital(
      contract.rebates,
      contract.contractType === "capital" ? "tie_in" : contract.contractType,
    )
    const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
    return serialize({
      ...empty,
      hasSchedule: false,
      capitalCost,
      financedPrincipal: capitalCost,
      paidToDate,
      remainingBalance: Math.max(0, capitalCost - paidToDate),
      rebateAppliedToCapital,
      paymentsAppliedToCapital,
      contractType: contract.contractType,
    })
  }

  const allLineItemsMonthly = lineItems.every(
    (i) => i.paymentCadence === "monthly",
  )
  const contractLevelCadence =
    toCadence(contract.performancePeriod) ?? toCadence(contract.rebatePayPeriod)
  const contractCadence = allLineItemsMonthly ? contractLevelCadence : undefined

  const capitalCost = sumCapitalCost(lineItems)
  const downPayment = sumInitialSales(lineItems)
  const financedPrincipal = sumFinancedPrincipal(lineItems)
  const interestRate = lineItems[0]!.interestRate
  const termMonths = Math.max(...lineItems.map((i) => i.termMonths))

  if (financedPrincipal <= 0 || termMonths <= 0) return empty

  let entries: AmortizationEntry[]
  let period: "monthly" | "quarterly" | "semi_annual" | "annual"
  if (
    contract.amortizationShape === "custom" &&
    contract.amortizationRows.length > 0
  ) {
    entries = contract.amortizationRows.map((r) => ({
      periodNumber: r.periodNumber,
      openingBalance: Number(r.openingBalance),
      interestCharge: Number(r.interestCharge),
      principalDue: Number(r.principalDue),
      amortizationDue: Number(r.amortizationDue),
      closingBalance: Number(r.closingBalance),
    }))
    period = customScheduleCadence(lineItems)
  } else {
    const agg = aggregatePerItemSchedules(lineItems, contractCadence)
    entries = agg.entries
    period = agg.period
  }

  const start = new Date(contract.effectiveDate)
  const monthsStep = monthsPerPeriod(period)
  const today = new Date()
  const isTieIn = contract.contractType === "tie_in"
  const isCapital = contract.contractType === "capital"
  const allRebates: CollectedRebateLike[] = isTieIn
    ? [...contract.rebates]
    : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: {
          tieInCapitalContractId: contract.id,
          facilityId: contract.facilityId,
        },
      },
      select: { collectionDate: true, rebateCollected: true },
    })
    allRebates.push(...siblingRebates)
    if (contract.rebates.length > 0) {
      allRebates.push(...contract.rebates)
    }
  }
  const collectionsByPeriod =
    isTieIn || isCapital
      ? bucketCollectionsByPeriod(allRebates, start, entries.length, monthsStep)
      : new Map<number, number>()
  const schedule: ContractCapitalScheduleRow[] = entries.map((e) => {
    const periodDate = addMonths(start, e.periodNumber * monthsStep)
    return {
      periodNumber: e.periodNumber,
      periodDate: periodDate.toISOString(),
      openingBalance: e.openingBalance,
      interestCharge: e.interestCharge,
      principalDue: e.principalDue,
      amortizationDue: e.amortizationDue,
      closingBalance: e.closingBalance,
      rebateAppliedThisPeriod: collectionsByPeriod.get(e.periodNumber) ?? 0,
    }
  })

  const elapsedPeriods = schedule.filter(
    (r) => new Date(r.periodDate).getTime() <= today.getTime(),
  ).length

  const rebateAppliedToCapital = sumRebateAppliedToCapital(
    allRebates,
    isCapital ? "tie_in" : contract.contractType,
  )

  const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)

  let projectedEndOfTermBalance: number | null = null
  if (remainingBalance > 0 && elapsedPeriods > 0) {
    const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000)
    const trailing = schedule
      .slice(0, elapsedPeriods)
      .filter((r) => new Date(r.periodDate).getTime() >= ninetyDaysAgo.getTime())
    const windowPrincipal = trailing.length > 0
      ? trailing.reduce((a, r) => a + r.principalDue, 0)
      :
        schedule[elapsedPeriods - 1]!.principalDue
    const avgMonthlyPrincipal =
      trailing.length > 0
        ? windowPrincipal / (trailing.length * monthsStep)
        : windowPrincipal / monthsStep
    const lastRow = schedule[schedule.length - 1]
    const termEndMs = lastRow
      ? new Date(lastRow.periodDate).getTime()
      : today.getTime()
    const monthsRemaining = Math.max(
      0,
      (termEndMs - today.getTime()) / (1000 * 60 * 60 * 24 * 30),
    )
    const projectedPaydown = avgMonthlyPrincipal * monthsRemaining
    projectedEndOfTermBalance = Math.max(0, remainingBalance - projectedPaydown)
  } else if (remainingBalance === 0) {
    projectedEndOfTermBalance = 0
  } else {
    projectedEndOfTermBalance = remainingBalance
  }

  const {
    value: minAnnualPurchase,
    source: minAnnualPurchaseSource,
    commitmentCount: minAnnualPurchaseCommitmentCount,
  } = selectMinAnnualPurchase(contract.terms)

  const { start: windowStart, end: windowEnd } = getTrailing12MonthWindow()
  const rolling12FacilityWhere = cogFacilityWhere(
    contractAccrualFacilityIds(contract, facility.id),
  )
  const [cogAgg, cogVendorAgg, periodAgg] = await Promise.all([
    prisma.cOGRecord.aggregate({
      where: {
        ...rolling12FacilityWhere,
        contractId: contract.id,
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.cOGRecord.aggregate({
      where: {
        ...rolling12FacilityWhere,
        vendorId: contract.vendorId,
        transactionDate: { gte: windowStart, lte: windowEnd },
      },
      _sum: { extendedPrice: true },
    }),
    prisma.contractPeriod.aggregate({
      where: {
        contractId: contract.id,
        periodStart: { gte: windowStart },
        periodEnd: { lte: windowEnd },
      },
      _sum: { totalSpend: true },
    }),
  ])
  const cogSpend = Number(cogAgg._sum.extendedPrice ?? 0)
  const cogVendorSpend = Number(cogVendorAgg._sum.extendedPrice ?? 0)
  const periodSpend = Number(periodAgg._sum.totalSpend ?? 0)
  const rolling12Spend =
    periodSpend > 0 ? periodSpend : cogSpend > 0 ? cogSpend : cogVendorSpend

  const paceMonthlyRunRate = rolling12Spend / 12
  const minAnnualPace =
    minAnnualPurchase == null
      ? null
      : {
          projectedAnnualSpend: paceMonthlyRunRate * 12,
          onPaceToMeet: paceMonthlyRunRate * 12 >= minAnnualPurchase,
          monthlySpendNeeded: Math.max(
            0,
            (minAnnualPurchase - rolling12Spend) / 12,
          ),
        }

  let currentTierPercent = 0
  for (const t of contract.terms) {
    if (t.tiers.length === 0) continue
    const { rebatePercent } = computeRebateFromPrismaTiers(
      rolling12Spend,
      t.tiers,
      { method: t.rebateMethod ?? "cumulative" },
    )
    if (rebatePercent > 0) {
      currentTierPercent = rebatePercent
    } else {
      const firstPct = t.tiers
        .filter((x) => x.rebateType === "percent_of_spend")
        .map((x) => Number(x.rebateValue) * 100)
        .find((p) => p > 0)
      currentTierPercent = firstPct ?? 0
    }
    break
  }

  if (
    currentTierPercent === 0 &&
    contract.terms.some((t) => t.termType === "carve_out")
  ) {
    const carveAgg = await prisma.contractPricing.aggregate({
      where: { contractId: contract.id, carveOutPercent: { not: null } },
      _avg: { carveOutPercent: true },
    })
    const avgCarveFraction = Number(carveAgg._avg.carveOutPercent ?? 0)
    if (avgCarveFraction > 0) currentTierPercent = avgCarveFraction * 100
  }

  const monthsRemaining = Math.max(
    0,
    (schedule.length - elapsedPeriods) * monthsStep,
  )

  return {
    hasSchedule: true,
    capitalCost,
    downPayment,
    financedPrincipal,
    interestRate,
    termMonths,
    period,
    schedule,
    elapsedPeriods,
    remainingBalance,
    paidToDate,
    rebateAppliedToCapital,
    paymentsAppliedToCapital,
    projectedEndOfTermBalance,
    contractType: contract.contractType,
    minAnnualPurchase,
    minAnnualPurchaseSource,
    minAnnualPurchaseCommitmentCount,
    minAnnualPace,
    rolling12Spend,
    currentTierPercent,
    monthsRemaining,
    capitalLineItems: lineItems,
  }
}

export async function getVendorContractCapitalSchedule(
  contractId: string,
): Promise<ContractCapitalScheduleResult> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()

  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: {
      id: true,
      name: true,
      contractType: true,
      vendorId: true,
      facilityId: true,
      effectiveDate: true,
      amortizationShape: true,
      amortizationRows: { orderBy: { periodNumber: "asc" } },
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      totalValue: true,
      payments: { select: { paymentAmount: true } },
      creditEntries: { select: { creditAmount: true } },
      rebates: { select: { collectionDate: true, rebateCollected: true } },
    },
  })

  const empty = emptyCapitalScheduleResult(contract?.contractType ?? "usage")

  if (!contract) return empty

  const paymentsAppliedToCapital =
    (contract.payments ?? []).reduce((s, p) => s + Number(p.paymentAmount), 0) +
    (contract.creditEntries ?? []).reduce((s, c) => s + Number(c.creditAmount), 0)

  const lineItems = normalizeCapitalLineItems(contract)
  if (lineItems.length === 0) {
    const capitalCost =
      contract.contractType === "capital" ? Number(contract.totalValue) : 0
    if (!(capitalCost > 0)) return empty
    const rebateAppliedToCapital = sumRebateAppliedToCapital(
      contract.rebates,
      contract.contractType === "capital" ? "tie_in" : contract.contractType,
    )
    const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
    return serialize({
      ...empty,
      hasSchedule: false,
      capitalCost,
      financedPrincipal: capitalCost,
      paidToDate,
      remainingBalance: Math.max(0, capitalCost - paidToDate),
      rebateAppliedToCapital,
      paymentsAppliedToCapital,
      contractType: contract.contractType,
    })
  }

  const capitalCost = sumCapitalCost(lineItems)
  const downPayment = sumInitialSales(lineItems)
  const financedPrincipal = sumFinancedPrincipal(lineItems)
  const interestRate = lineItems[0]!.interestRate
  const termMonths = Math.max(...lineItems.map((i) => i.termMonths))

  if (financedPrincipal <= 0 || termMonths <= 0) return empty

  let entries
  let period: "monthly" | "quarterly" | "semi_annual" | "annual"
  if (
    contract.amortizationShape === "custom" &&
    contract.amortizationRows.length > 0
  ) {
    entries = contract.amortizationRows.map((r) => ({
      periodNumber: r.periodNumber,
      openingBalance: Number(r.openingBalance),
      interestCharge: Number(r.interestCharge),
      principalDue: Number(r.principalDue),
      amortizationDue: Number(r.amortizationDue),
      closingBalance: Number(r.closingBalance),
    }))
    period = customScheduleCadence(lineItems)
  } else {
    const agg = aggregatePerItemSchedules(lineItems)
    entries = agg.entries
    period = agg.period
  }

  const start = new Date(contract.effectiveDate)
  const monthsStep = monthsPerPeriod(period)
  const today = new Date()

  const isTieIn = contract.contractType === "tie_in"
  const isCapital = contract.contractType === "capital"
  const allRebates: CollectedRebateLike[] = isTieIn ? [...contract.rebates] : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: {
          tieInCapitalContractId: contract.id,
          vendorId: vendor.id,
        },
      },
      select: { collectionDate: true, rebateCollected: true },
    })
    allRebates.push(...siblingRebates)
    if (contract.rebates.length > 0) {
      allRebates.push(...contract.rebates)
    }
  }

  const collectionsByPeriod =
    isTieIn || isCapital
      ? bucketCollectionsByPeriod(allRebates, start, entries.length, monthsStep)
      : new Map<number, number>()

  const schedule: ContractCapitalScheduleRow[] = entries.map((e) => {
    const periodDate = addMonths(start, e.periodNumber * monthsStep)
    return {
      periodNumber: e.periodNumber,
      periodDate: periodDate.toISOString(),
      openingBalance: e.openingBalance,
      interestCharge: e.interestCharge,
      principalDue: e.principalDue,
      amortizationDue: e.amortizationDue,
      closingBalance: e.closingBalance,
      rebateAppliedThisPeriod: collectionsByPeriod.get(e.periodNumber) ?? 0,
    }
  })

  const elapsedPeriods = schedule.filter(
    (r) => new Date(r.periodDate).getTime() <= today.getTime(),
  ).length

  const rebateAppliedToCapital = sumRebateAppliedToCapital(
    allRebates,
    isCapital ? "tie_in" : contract.contractType,
  )

  const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)

  return serialize({
    hasSchedule: true,
    capitalCost,
    downPayment,
    financedPrincipal,
    interestRate,
    termMonths,
    period,
    schedule,
    elapsedPeriods,
    remainingBalance,
    paidToDate,
    rebateAppliedToCapital,
    paymentsAppliedToCapital,
    projectedEndOfTermBalance: null,
    contractType: contract.contractType,
    minAnnualPurchase: null,
    minAnnualPurchaseSource: null,
    minAnnualPurchaseCommitmentCount: 0,
    minAnnualPace: null,
    rolling12Spend: 0,
    currentTierPercent: 0,
    monthsRemaining: Math.max(
      0,
      termMonths - elapsedPeriods * monthsPerPeriod(period),
    ),
    capitalLineItems: lineItems,
  })
}

export type {
  ContractCapitalProjection,
} from "@/lib/contracts/capital-schedule-types"

const PROJECTION_SELECT = {
  id: true,
  name: true,
  contractType: true,
  effectiveDate: true,
  expirationDate: true,
  facilityId: true,
  contractFacilities: { select: { facilityId: true } },
  capitalLineItems: { orderBy: { createdAt: "asc" as const } },
  rebates: {
    select: {
      collectionDate: true,
      rebateCollected: true,
    },
  },
} as const

const EMPTY_PROJECTION: ContractCapitalProjection = {
  hasProjection: false,
  monthlyPaydownRun: 0,
  projectedMonthsToPayoff: null,
  projectedEndOfTermBalance: 0,
  termMonthsRemaining: 0,
  paidOffBeforeTermEnd: false,
  remainingBalance: 0,
}

type _ProjectionContract = Prisma.ContractGetPayload<{
  select: typeof PROJECTION_SELECT
}>

export async function getContractCapitalProjection(
  contractId: string,
): Promise<ContractCapitalProjection> {
  const { facility } = await requireFacility()

  const contract = await prisma.contract.findFirst({
    where: contractOwnershipWhere(contractId, facility.id),
    select: PROJECTION_SELECT,
  })
  if (!contract) return EMPTY_PROJECTION
  return _projectCapital(contract, contractAccrualFacilityIds(contract, facility.id))
}

export async function getVendorContractCapitalProjection(
  contractId: string,
): Promise<ContractCapitalProjection> {
  const { vendor, divisionIds } = await requireVendorDivisionScope()
  const contract = await prisma.contract.findFirst({
    where: primaryContractOwnershipWhereVendor(contractId, vendor.id, divisionIds),
    select: PROJECTION_SELECT,
  })
  if (!contract) return EMPTY_PROJECTION
  const facilityIds = contractParticipatingFacilityIds(contract)
  if (facilityIds.length === 0) return EMPTY_PROJECTION
  return _projectCapital(contract, facilityIds)
}

async function _projectCapital(
  contract: _ProjectionContract,
  facilityIds: readonly string[],
): Promise<ContractCapitalProjection> {
  const empty = EMPTY_PROJECTION
  const facilityWhere = cogFacilityWhere(facilityIds)

  const lineItems = normalizeCapitalLineItems(contract)
  if (lineItems.length === 0) return empty
  const financedPrincipal = sumFinancedPrincipal(lineItems)
  const termMonths = Math.max(...lineItems.map((i) => i.termMonths))
  if (financedPrincipal <= 0 || termMonths <= 0) return empty

  const today = new Date()
  const isCapitalRow = contract.contractType === "capital"
  let allRebates: CollectedRebateLike[] =
    contract.contractType === "tie_in" ? [...contract.rebates] : []
  if (isCapitalRow) {
    const sib = await prisma.rebate.findMany({
      where: {
        contract: {
          tieInCapitalContractId: contract.id,
          ...facilityWhere,
        },
      },
      select: { collectionDate: true, rebateCollected: true },
    })
    allRebates = [...sib, ...contract.rebates]
  }
  const useSiblingTrailing90 = isCapitalRow

  const paidToDate = sumRebateAppliedToCapital(
    allRebates,
    isCapitalRow ? "tie_in" : contract.contractType,
  )
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)

  const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000)
  const rebateAgg = await prisma.rebate.aggregate({
    where: useSiblingTrailing90
      ? {
          OR: [
            {
              contract: {
                tieInCapitalContractId: contract.id,
                ...facilityWhere,
              },
            },
            { contractId: contract.id, ...facilityWhere },
          ],
          payPeriodEnd: { gte: ninetyDaysAgo, lte: today },
        }
      : {
          contractId: contract.id,
          ...facilityWhere,
          payPeriodEnd: { gte: ninetyDaysAgo, lte: today },
        },
    _sum: { rebateEarned: true },
  })
  const trailing90Rebate = Number(rebateAgg._sum.rebateEarned ?? 0)
  let monthlyPaydownRun = (trailing90Rebate / 90) * 30

  if (monthlyPaydownRun <= 0 && paidToDate > 0) {
    const monthsElapsed = Math.max(
      1,
      (today.getTime() - new Date(contract.effectiveDate).getTime()) /
        (1000 * 60 * 60 * 24 * 30),
    )
    monthlyPaydownRun = paidToDate / monthsElapsed
  }

  const projectedMonthsToPayoff =
    monthlyPaydownRun > 0 && remainingBalance > 0
      ? Math.ceil(remainingBalance / monthlyPaydownRun)
      : null

  const expiration = contract.expirationDate
    ? new Date(contract.expirationDate)
    : null
  const termMonthsRemaining = expiration
    ? Math.max(
        0,
        (expiration.getTime() - today.getTime()) /
          (1000 * 60 * 60 * 24 * 30),
      )
    : 0

  const rawEndOfTerm =
    remainingBalance - monthlyPaydownRun * termMonthsRemaining
  const paidOffBeforeTermEnd = rawEndOfTerm <= 0 && remainingBalance > 0
  const projectedEndOfTermBalance = Math.max(0, rawEndOfTerm)

  return {
    hasProjection: true,
    monthlyPaydownRun,
    projectedMonthsToPayoff,
    projectedEndOfTermBalance,
    termMonthsRemaining,
    paidOffBeforeTermEnd,
    remainingBalance,
  }
}

"use server"

import {
  contractsPrimaryOwnedByVendor,
  primaryContractOwnershipWhereVendor,
} from "@/lib/actions/contracts-vendor-auth"
import { requireVendorDivisionScope } from "@/lib/divisions/caller-divisions"
import { prisma } from "@/lib/db"
import type { Prisma } from "@/lib/generated/prisma/client"
import { requireFacility } from "@/lib/actions/auth"
import { computeRebateFromPrismaTiers } from "@/lib/rebates/calculate"
import { computeBundleStatus } from "@/lib/contracts/bundle-compute"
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
import {
  CAPITAL_SPLIT_CONTRACT_SELECT,
  attachTieInCapitalTargets,
  loadTieInCapitalTargets,
  loadCollectedCapitalPaydown,
  splitCollectedRebates,
  type CapitalApplicationContract,
  type CapitalLedgerScope,
  type ContractTypedRebate,
} from "@/lib/contracts/rebate-capital-filter"
import { selectMinAnnualPurchase } from "@/lib/contracts/min-annual-selection"
import { loadRolling12MatchedSpend } from "@/lib/contracts/rolling12-matched-spend"
import { loadContractsCurrentSpend } from "@/lib/contracts/contract-current-spend"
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
import { tieInSiblingContractWhere } from "@/lib/contracts/tie-in-capital-link"
import type {
  ContractCapitalProjection,
  ContractCapitalScheduleResult,
  ContractCapitalScheduleRow,
} from "@/lib/contracts/capital-schedule-types"

type CapitalSplitRebate = CollectedRebateLike & ContractTypedRebate & { id: string }

async function splitWithCapitalShares(
  rows: readonly CapitalSplitRebate[],
  ledgerScope: CapitalLedgerScope,
) {
  return splitCollectedRebates(await loadTieInCapitalTargets(prisma, rows, ledgerScope))
}

function tagContract(
  rows: readonly (CollectedRebateLike & { id: string })[],
  contract: CapitalApplicationContract,
): CapitalSplitRebate[] {
  return rows.map((r) => ({
    id: r.id,
    collectionDate: r.collectionDate,
    rebateCollected: r.rebateCollected,
    contract,
  }))
}

export async function getContractTieInBundle(contractId: string) {
  const { facility } = await requireFacility()

  const bundle = await prisma.tieInBundle.findFirst({
    where: {
      primaryContractId: contractId,
      primaryContract: { is: contractsOwnedByFacility(facility.id) },
    },
    select: { id: true },
  })

  if (!bundle) {
    return serialize({ bundle: null })
  }

  const status = await computeBundleStatus(prisma, bundle.id, facility.id)
  if (!status) {
    return serialize({ bundle: null })
  }

  return serialize({ bundle: { id: bundle.id, status } })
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
      tieInCapitalContractId: true,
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
          id: true,
          collectionDate: true,
          rebateCollected: true,
        },
      },
      additionalVendorIds: true,
      terms: {
        select: {
          appliesTo: true,
          categories: true,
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
    const rebateCapitalSplit = await splitWithCapitalShares(
      tagContract(contract.rebates, contract),
      null,
    )
    const rebateAppliedToCapital = rebateCapitalSplit.capitalPaydown
    const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
    return serialize({
      ...empty,
      hasSchedule: false,
      capitalCost,
      financedPrincipal: capitalCost,
      paidToDate,
      remainingBalance: Math.max(0, capitalCost - paidToDate),
      rebateAppliedToCapital,
      rebateCapitalSplit,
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
  const allRebates: CapitalSplitRebate[] = isTieIn
    ? tagContract(contract.rebates, contract)
    : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: tieInSiblingContractWhere(contract),
      },
      select: {
        id: true,
        collectionDate: true,
        rebateCollected: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    })
    allRebates.push(
      ...attachTieInCapitalTargets(siblingRebates, [
        { id: contract.id, vendorId: contract.vendorId, facilityId: contract.facilityId },
      ]),
    )
    if (contract.rebates.length > 0) {
      allRebates.push(...tagContract(contract.rebates, contract))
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

  const rebateCapitalSplit = await splitWithCapitalShares(allRebates, null)
  const rebateAppliedToCapital = rebateCapitalSplit.capitalPaydown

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

  const rolling12Spend =
    (await loadContractsCurrentSpend([contract], facility.id)).get(contract.id)?.currentSpend ?? 0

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
    rebateCapitalSplit,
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
    linkedTieInCount: isCapital
      ? await prisma.contract.count({
          where: { AND: [{ facilityId: facility.id }, tieInSiblingContractWhere(contract)] },
        })
      : 0,
    linkedCapitalContract:
      isTieIn && contract.tieInCapitalContractId && contract.facilityId
        ? await prisma.contract.findFirst({
            where: {
              AND: [
                contractOwnershipWhere(contract.tieInCapitalContractId, facility.id),
                { vendorId: contract.vendorId, facilityId: contract.facilityId },
              ],
            },
            select: { id: true, name: true },
          })
        : null,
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
      tieInCapitalContractId: true,
      vendorId: true,
      facilityId: true,
      contractFacilities: { select: { facilityId: true } },
      effectiveDate: true,
      amortizationShape: true,
      amortizationRows: { orderBy: { periodNumber: "asc" } },
      capitalLineItems: { orderBy: { createdAt: "asc" } },
      totalValue: true,
      payments: { select: { paymentAmount: true } },
      creditEntries: { select: { creditAmount: true } },
      rebates: { select: { id: true, collectionDate: true, rebateCollected: true } },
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
    const rebateCapitalSplit = await splitWithCapitalShares(
      tagContract(contract.rebates, contract),
      contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
    )
    const rebateAppliedToCapital = rebateCapitalSplit.capitalPaydown
    const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
    return serialize({
      ...empty,
      hasSchedule: false,
      capitalCost,
      financedPrincipal: capitalCost,
      paidToDate,
      remainingBalance: Math.max(0, capitalCost - paidToDate),
      rebateAppliedToCapital,
      rebateCapitalSplit,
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
  const allRebates: CapitalSplitRebate[] = isTieIn
    ? tagContract(contract.rebates, contract)
    : []
  if (isCapital) {
    const siblingRebates = await prisma.rebate.findMany({
      where: {
        contract: {
          AND: [
            tieInSiblingContractWhere(contract),
            contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
          ],
        },
      },
      select: {
        id: true,
        collectionDate: true,
        rebateCollected: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    })
    allRebates.push(
      ...attachTieInCapitalTargets(siblingRebates, [
        { id: contract.id, vendorId: contract.vendorId, facilityId: contract.facilityId },
      ]),
    )
    if (contract.rebates.length > 0) {
      allRebates.push(...tagContract(contract.rebates, contract))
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

  const rebateCapitalSplit = await splitWithCapitalShares(allRebates, contractsPrimaryOwnedByVendor(vendor.id, divisionIds))
  const rebateAppliedToCapital = rebateCapitalSplit.capitalPaydown

  const paidToDate = rebateAppliedToCapital + paymentsAppliedToCapital
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)
  const rolling12Spend = await loadRolling12MatchedSpend(
    contract.id,
    contractParticipatingFacilityIds(contract),
  )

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
    rebateCapitalSplit,
    paymentsAppliedToCapital,
    projectedEndOfTermBalance: null,
    contractType: contract.contractType,
    minAnnualPurchase: null,
    minAnnualPurchaseSource: null,
    minAnnualPurchaseCommitmentCount: 0,
    minAnnualPace: null,
    rolling12Spend,
    currentTierPercent: 0,
    monthsRemaining: Math.max(
      0,
      termMonths - elapsedPeriods * monthsPerPeriod(period),
    ),
    capitalLineItems: lineItems,
    linkedTieInCount: isCapital
      ? await prisma.contract.count({
          where: {
            AND: [
              { vendorId: vendor.id },
              tieInSiblingContractWhere(contract),
              contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
            ],
          },
        })
      : 0,
    linkedCapitalContract:
      isTieIn && contract.tieInCapitalContractId && contract.facilityId
        ? await prisma.contract.findFirst({
            where: {
              AND: [
                { vendorId: contract.vendorId, facilityId: contract.facilityId },
                primaryContractOwnershipWhereVendor(
                  contract.tieInCapitalContractId,
                  vendor.id,
                  divisionIds,
                ),
              ],
            },
            select: { id: true, name: true },
          })
        : null,
  })
}

export type {
  ContractCapitalProjection,
} from "@/lib/contracts/capital-schedule-types"

const PROJECTION_SELECT = {
  id: true,
  name: true,
  contractType: true,
  tieInCapitalContractId: true,
  vendorId: true,
  effectiveDate: true,
  expirationDate: true,
  facilityId: true,
  contractFacilities: { select: { facilityId: true } },
  capitalLineItems: { orderBy: { createdAt: "asc" as const } },
  rebates: {
    select: {
      id: true,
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
  return _projectCapital(contract, contractAccrualFacilityIds(contract, facility.id), null)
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
  return _projectCapital(
    contract,
    facilityIds,
    contractsPrimaryOwnedByVendor(vendor.id, divisionIds),
  )
}

async function _projectCapital(
  contract: _ProjectionContract,
  facilityIds: readonly string[],
  vendorSiblingScope: Prisma.ContractWhereInput | null,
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
  const allRebates: CapitalSplitRebate[] =
    contract.contractType === "tie_in" ? tagContract(contract.rebates, contract) : []
  const siblingWhere: Prisma.ContractWhereInput = vendorSiblingScope
    ? { AND: [tieInSiblingContractWhere(contract), vendorSiblingScope] }
    : tieInSiblingContractWhere(contract)
  if (isCapitalRow) {
    const sib = await prisma.rebate.findMany({
      where: { contract: siblingWhere },
      select: {
        id: true,
        collectionDate: true,
        rebateCollected: true,
        contract: { select: CAPITAL_SPLIT_CONTRACT_SELECT },
      },
    })
    allRebates.push(
      ...attachTieInCapitalTargets(sib, [
        { id: contract.id, vendorId: contract.vendorId, facilityId: contract.facilityId },
      ]),
      ...tagContract(contract.rebates, contract),
    )
  }
  const useSiblingTrailing90 = isCapitalRow

  const paidToDate = await loadCollectedCapitalPaydown(prisma, allRebates, vendorSiblingScope)
  const remainingBalance = Math.max(0, financedPrincipal - paidToDate)

  const ninetyDaysAgo = new Date(today.getTime() - 90 * 24 * 60 * 60 * 1000)
  const rebateAgg = await prisma.rebate.aggregate({
    where: useSiblingTrailing90
      ? {
          OR: [
            { contract: siblingWhere },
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

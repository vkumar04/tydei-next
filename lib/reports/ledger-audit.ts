import {
  isAccrualSpendRow,
  isContractTaggedSpendRow,
  isCarvedOutSpendRow,
  type CarveOutSpendExclusion,
} from "@/lib/contracts/accrual-spend-filter"
import { sumCollectedRebates } from "@/lib/contracts/rebate-collected-filter"
import {
  isRebateEarnedInWindow,
  sumEarnedRebatesLifetime,
} from "@/lib/contracts/rebate-earned-filter"
import { rebatePeriodEnded, sumOutstandingRebates } from "@/lib/contracts/rebate-outstanding"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { inferTypeFromNotes } from "@/lib/reports/infer-type"
import { termTypeLabel } from "@/lib/reports/labels"
import {
  AUDIT_LINE_DISPLAY_CAP,
  type AuditContractInfo,
  type AuditPurchase,
  type AuditTier,
  type RebateCalcAudit,
} from "@/lib/reports/audit-trail"

type NumericLike = { toString(): string } | number | string | null | undefined

export type AuditExclusionCategory = NonNullable<AuditPurchase["exclusionCategory"]>

export interface AuditCogLine {
  id: string
  poNumber: string | null
  vendorItemNo: string | null
  inventoryDescription: string | null
  transactionDate: Date
  extendedPrice: NumericLike
  contractId: string | null
  matchStatus: string
  vendorId?: string | null
  category?: string | null
}

export interface AuditAccrualScope {
  vendorIds: readonly string[]
  categories: ReadonlySet<string> | null
}

export interface AuditLedgerRebate {
  id: string
  payPeriodStart: Date
  payPeriodEnd: Date
  rebateEarned: NumericLike
  rebateCollected: NumericLike
  collectionDate: Date | null
  notes: string | null
}

export interface AuditLadderTier {
  tierNumber: number
  tierName: string | null
  spendMin: NumericLike
  rebateValue: NumericLike
  rebateType: string | null
}

export interface AuditOpenPeriod {
  periodStart: string
  periodEnd: string
  tierSpend: number
  currentTier: number
  currentPayable: number
}

export interface AuditLedgerRow {
  id: string
  periodStart: Date
  periodEnd: Date
  source: string
  earned: number
  collected: number
  collectionDate: Date | null
  closed: boolean
}

export interface LedgerRebateCalcAudit extends RebateCalcAudit {
  window: { start: Date; end: Date } | null
  rateUnit: "percent" | "dollars"
  lineCounts: { included: number; excluded: number }
  ledger: {
    rows: AuditLedgerRow[]
    earnedToDate: number
    collectedToDate: number
    outstanding: number
  }
}

const DAY_MS = 86_400_000

export function auditLineDateRange(input: {
  openPeriod: Pick<AuditOpenPeriod, "periodStart" | "periodEnd"> | null
  effectiveDate: Date
  expirationDate: Date
  asOf: Date
}): { gte: Date; lte: Date } {
  const start = input.openPeriod
    ? new Date(input.openPeriod.periodStart)
    : input.effectiveDate
  const end = input.openPeriod
    ? new Date(input.openPeriod.periodEnd)
    : input.expirationDate
  const endOfWindow = new Date(end.getTime() + DAY_MS - 1)
  return {
    gte: start,
    lte: endOfWindow < input.asOf ? endOfWindow : input.asOf,
  }
}

export function classifyAuditCogLine(
  line: AuditCogLine,
  contractId: string,
  carveOut: CarveOutSpendExclusion | null,
  accrualScope: AuditAccrualScope | null = null,
): AuditPurchase {
  const base = {
    poNumber: line.poNumber?.trim() || line.vendorItemNo?.trim() || "—",
    date: line.transactionDate,
    amount: Number(line.extendedPrice ?? 0),
  }
  const vendorCounted = accrualScope
    ? isAccrualSpendRow(line, { id: contractId, vendorIds: accrualScope.vendorIds })
    : isContractTaggedSpendRow(line, contractId)
  const inCategoryScope =
    !accrualScope ||
    accrualScope.categories === null ||
    accrualScope.categories.has(line.category ?? "")
  if (vendorCounted && !inCategoryScope) {
    return {
      ...base,
      exclusionReason: "Outside the contract's category scope",
      exclusionCategory: "out_of_scope",
    }
  }
  if (vendorCounted) {
    if (isCarvedOutSpendRow(line, carveOut)) {
      return {
        ...base,
        exclusionReason: "Carved-out item, earned under its own carve-out term",
        exclusionCategory: "carve_out",
      }
    }
    return base
  }
  if (line.contractId && line.contractId !== contractId) {
    return {
      ...base,
      exclusionReason: "Matched to a different contract",
      exclusionCategory: "out_of_scope",
    }
  }
  switch (line.matchStatus) {
    case "off_contract_item":
      return {
        ...base,
        exclusionReason: "Item not on the contract's pricing",
        exclusionCategory: "off_contract",
      }
    case "pending":
      return {
        ...base,
        exclusionReason: "Not matched yet. Re-run matching on the COG data page",
        exclusionCategory: "excluded_item",
      }
    default:
      return {
        ...base,
        exclusionReason: "Outside the contract's scope",
        exclusionCategory: "out_of_scope",
      }
  }
}

function tierLabel(tier: Pick<AuditLadderTier, "tierName" | "tierNumber">): string {
  return tier.tierName?.trim() || `Tier ${tier.tierNumber}`
}

export function buildLedgerRebateCalcAudit(input: {
  contract: AuditContractInfo
  ladderTiers: readonly AuditLadderTier[]
  openPeriod: AuditOpenPeriod | null
  lines: readonly AuditCogLine[]
  carveOut: CarveOutSpendExclusion | null
  rebates: readonly AuditLedgerRebate[]
  asOf: Date
  accrualScope?: AuditAccrualScope | null
}): LedgerRebateCalcAudit {
  const { contract, ladderTiers, openPeriod, carveOut, asOf } = input
  const sortedTiers = [...ladderTiers].sort((a, b) => a.tierNumber - b.tierNumber)
  const rebateType = sortedTiers[0]?.rebateType ?? "percent_of_spend"
  const rateUnit = rebateType === "percent_of_spend" ? "percent" : "dollars"
  const tiers: AuditTier[] = sortedTiers.map((t, i) => {
    const next = sortedTiers[i + 1]
    return {
      name: tierLabel(t),
      minSpend: Number(t.spendMin ?? 0),
      maxSpend: next ? Number(next.spendMin ?? 0) : null,
      rebateRate: toDisplayRebateValue(
        String(t.rebateType ?? "percent_of_spend"),
        Number(t.rebateValue ?? 0),
      ),
    }
  })

  const current = openPeriod
    ? sortedTiers.find((t) => t.tierNumber === openPeriod.currentTier) ?? null
    : null
  const currentTierName = current
    ? tierLabel(current)
    : openPeriod
      ? "Below first tier"
      : "No open period"
  const currentTierRate = current
    ? tiers[sortedTiers.indexOf(current)]?.rebateRate ?? 0
    : 0

  const purchases = input.lines
    .map((line) => classifyAuditCogLine(line, contract.id, carveOut, input.accrualScope ?? null))
    .sort((a, b) => b.date.getTime() - a.date.getTime())
  const included = purchases.filter((p) => !p.exclusionReason)
  const excluded = purchases.filter((p) => p.exclusionReason)

  const exclusionTotals = new Map<
    AuditExclusionCategory,
    { amount: number; reasons: Set<string> }
  >()
  for (const p of excluded) {
    if (!p.exclusionCategory || !p.exclusionReason) continue
    const entry = exclusionTotals.get(p.exclusionCategory) ?? {
      amount: 0,
      reasons: new Set<string>(),
    }
    entry.amount += p.amount
    entry.reasons.add(p.exclusionReason)
    exclusionTotals.set(p.exclusionCategory, entry)
  }

  const lineSpend = included.reduce((s, p) => s + p.amount, 0)
  const totalEligibleSpend = openPeriod ? openPeriod.tierSpend : lineSpend
  const grossRebate = openPeriod ? openPeriod.currentPayable : 0

  const ledgerRows: AuditLedgerRow[] = [...input.rebates]
    .sort((a, b) => b.payPeriodEnd.getTime() - a.payPeriodEnd.getTime())
    .map((r) => {
      const inferred = inferTypeFromNotes(r.notes)
      return {
        id: r.id,
        periodStart: r.payPeriodStart,
        periodEnd: r.payPeriodEnd,
        source: termTypeLabel(inferred.fallbackType),
        earned: Number(r.rebateEarned ?? 0),
        collected: Number(r.rebateCollected ?? 0),
        collectionDate: r.collectionDate,
        closed: isRebateEarnedInWindow(r, null, asOf),
      }
    })
  const earnedToDate = sumEarnedRebatesLifetime(input.rebates, asOf)
  const collectedToDate = sumCollectedRebates(
    input.rebates.filter((r) => rebatePeriodEnded(r, asOf)),
  )
  const outstanding = sumOutstandingRebates(input.rebates, asOf)

  const money = (n: number) =>
    `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`
  const rateText =
    rateUnit === "percent" ? `${currentTierRate}%` : `${money(currentTierRate)} per unit`
  const formula =
    "Open-period payable = qualifying spend at the tier reached this period"
  const detailedFormula = openPeriod
    ? `${money(totalEligibleSpend)} qualifying spend → ${currentTierName} (${rateText}) → ${money(grossRebate)} payable so far`
    : "No evaluation period is open for this contract."

  return {
    contract,
    tiers,
    currentTier: currentTierName,
    tierDefinition:
      "The tier is set by qualifying spend in the open evaluation period.",
    calc: {
      totalEligibleSpend,
      currentTierRate,
      grossRebate,
      adjustments: [],
      exclusions: [...exclusionTotals.entries()].map(([category, v]) => ({
        category,
        amount: v.amount,
        description: [...v.reasons].join(" · "),
      })),
      netRebate: grossRebate,
      formula,
      detailedFormula,
    },
    inclusions: included.slice(0, AUDIT_LINE_DISPLAY_CAP).map((p) => ({
      poNumber: p.poNumber,
      date: p.date,
      amount: p.amount,
      status: "included" as const,
    })),
    excludedPOs: excluded.slice(0, AUDIT_LINE_DISPLAY_CAP).map((p) => ({
      poNumber: p.poNumber,
      date: p.date,
      amount: p.amount,
      reason: p.exclusionReason ?? "",
    })),
    window: openPeriod
      ? { start: new Date(openPeriod.periodStart), end: new Date(openPeriod.periodEnd) }
      : null,
    rateUnit,
    lineCounts: { included: included.length, excluded: excluded.length },
    ledger: {
      rows: ledgerRows,
      earnedToDate,
      collectedToDate,
      outstanding,
    },
  }
}

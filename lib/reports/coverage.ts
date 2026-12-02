import {
  buildRebateCalculationAudit,
  type AuditContractInfo,
  type AuditTier,
  type AuditPurchase,
  type RebateCalcAudit,
} from "@/lib/reports/audit-trail"
import { applyTiers } from "@/lib/rebates/calculate"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"

export interface CoverageEntry {
  effectiveDate: Date | null
  expirationDate: Date | null
}

export interface PricingItemForCoverage {
  vendorItemNo: string | null
  effectiveDate: Date | null
  expirationDate: Date | null
}

export function buildCoverageMap(
  pricingItems: PricingItemForCoverage[],
): Map<string, CoverageEntry[]> {
  const coverage = new Map<string, CoverageEntry[]>()
  for (const p of pricingItems) {
    if (!p.vendorItemNo) continue
    const entry: CoverageEntry = {
      effectiveDate: p.effectiveDate ?? null,
      expirationDate: p.expirationDate ?? null,
    }
    const existing = coverage.get(p.vendorItemNo)
    if (existing) existing.push(entry)
    else coverage.set(p.vendorItemNo, [entry])
  }
  return coverage
}

export function isCovered(
  coverage: Map<string, CoverageEntry[]>,
  vendorItemNo: string | null,
  date: Date,
): boolean {
  if (!vendorItemNo) return false
  const entries = coverage.get(vendorItemNo)
  if (!entries || entries.length === 0) return false
  const ms = date.getTime()
  return entries.some((e) => {
    if (e.effectiveDate && e.effectiveDate.getTime() > ms) return false
    if (e.expirationDate && e.expirationDate.getTime() < ms) return false
    return true
  })
}

export function inContractWindow(
  contractStart: Date | null,
  contractEnd: Date | null,
  date: Date,
): boolean {
  const ms = date.getTime()
  if (contractStart && contractStart.getTime() > ms) return false
  if (contractEnd && contractEnd.getTime() < ms) return false
  return true
}

export interface PoLineForAudit {
  vendorItemNo: string | null
  extendedPrice: unknown
  purchaseOrder: {
    poNumber: string
    orderDate: Date
  }
}

export function buildAuditPurchases(
  poLines: PoLineForAudit[],
  coverage: Map<string, CoverageEntry[]>,
  contractStart: Date | null,
  contractEnd: Date | null,
): AuditPurchase[] {
  return poLines.map((line) => {
    const amount = Number(line.extendedPrice ?? 0)
    const date = line.purchaseOrder.orderDate
    const inWindow = inContractWindow(contractStart, contractEnd, date)
    const covered = isCovered(coverage, line.vendorItemNo, date)

    if (covered && inWindow) {
      return {
        poNumber: line.purchaseOrder.poNumber,
        date,
        amount,
      }
    }
    if (!inWindow) {
      return {
        poNumber: line.purchaseOrder.poNumber,
        date,
        amount,
        exclusionReason: "Purchase outside contract date window",
        exclusionCategory: "out_of_scope",
      }
    }
    return {
      poNumber: line.purchaseOrder.poNumber,
      date,
      amount,
      exclusionReason: "Item not on contract pricing list",
      exclusionCategory: "off_contract" as const,
    }
  })
}

type NumericLike = { toString(): string } | number | string | null | undefined

export interface TierForAudit {
  tierName: string | null
  tierNumber: number
  spendMin: NumericLike
  spendMax: NumericLike
  rebateValue: NumericLike
  rebateType: string | null
}

export interface ContractForAudit {
  id: string
  name: string
  contractType: string
  effectiveDate: Date
  expirationDate: Date
  vendor: { name: string }
  terms: Array<{ tiers: TierForAudit[] }>
  pricingItems: PricingItemForCoverage[]
}

export function buildRebateCalcAudit(
  contract: ContractForAudit,
  poLines: PoLineForAudit[],
): RebateCalcAudit {
  const auditContract: AuditContractInfo = {
    id: contract.id,
    name: contract.name,
    vendor: contract.vendor.name,
    type: contract.contractType,
    effectiveDate: contract.effectiveDate,
    expirationDate: contract.expirationDate,
  }

  const primaryTerm = contract.terms[0]
  const tierRows = primaryTerm?.tiers ?? []
  const auditTiers: AuditTier[] = tierRows.map((t, i) => ({
    name: t.tierName?.trim() || `Tier ${t.tierNumber ?? i + 1}`,
    minSpend: Number(t.spendMin ?? 0),
    maxSpend:
      t.spendMax === null || t.spendMax === undefined
        ? null
        : Number(t.spendMax),
    rebateRate: toDisplayRebateValue(
      String(t.rebateType ?? "percent_of_spend"),
      Number(t.rebateValue ?? 0),
    ),
  }))

  const coverage = buildCoverageMap(contract.pricingItems)
  const contractStart = contract.effectiveDate
  const contractEnd = contract.expirationDate

  const purchases = buildAuditPurchases(
    poLines,
    coverage,
    contractStart,
    contractEnd,
  )

  const eligibleSpend = purchases.reduce(
    (s, p) => (p.exclusionReason ? s : s + p.amount),
    0,
  )
  let currentTierName = auditTiers[0]?.name ?? "Tier 1"
  if (tierRows.length > 0) {
    const { tierAchieved } = applyTiers(
      eligibleSpend,
      tierRows.map((t) => ({
        tierNumber: t.tierNumber,
        spendMin: t.spendMin as number,
        spendMax: t.spendMax as number,
        rebateValue: t.rebateValue as number,
      })),
    )
    const matchTier =
      tierRows.find((t) => t.tierNumber === tierAchieved) ??
      tierRows[tierAchieved - 1]
    if (matchTier) {
      const idx = tierRows.indexOf(matchTier)
      currentTierName =
        matchTier.tierName?.trim() ||
        `Tier ${matchTier.tierNumber ?? idx + 1}`
    }
  }

  return buildRebateCalculationAudit({
    contract: auditContract,
    tiers: auditTiers,
    currentTierName,
    purchases,
  })
}

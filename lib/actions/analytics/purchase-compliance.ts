"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import {
  complianceFromMatchStatus,
  complianceRatePercent,
  evaluatePurchaseCompliance as evaluatePurchaseAgainstContracts,
  type CogMatchStatusForCompliance,
  type ComplianceContract,
  type ComplianceViolation as ComplianceReason,
} from "@/lib/contracts/compliance"
import { parseComplianceWindow } from "@/lib/contracts/compliance-window"

export interface ComplianceViolation {
  type:
    | "OFF_CONTRACT_VENDOR"
    | "OUT_OF_PERIOD"
    | "UNAPPROVED_ITEM"
    | "PRICE_VARIANCE"
    | "UOM_REVIEW"
  severity: "ACCEPTABLE" | "WARNING" | "CRITICAL"
  message: string
  details?: Record<string, unknown>
}

export interface PurchaseAudit {
  cogId: string
  vendorId: string | null
  vendorName: string | null
  vendorItemNo: string | null
  transactionDate: string
  unitCost: number
  quantity: number
  isCompliant: boolean
  violations: ComplianceViolation[]
}

export interface ComplianceReport {
  totalPurchases: number
  compliantPurchases: number
  complianceRatePct: number | null
  criticalCount: number
  warningCount: number
  byType: Record<string, number>
  audits: PurchaseAudit[]
  auditSampleLimit: number
  auditSampleTruncated: boolean
  scanTruncated: boolean
}

export type ComplianceReportResult =
  | ({ ok: true } & ComplianceReport)
  | { ok: false; error: string }

const SCAN_CHUNK = 2_000

const SCAN_ROW_CEILING = 200_000

const DEFAULT_AUDIT_SAMPLE = 500
const MAX_AUDIT_SAMPLE = 5_000

export async function evaluatePurchaseCompliance(input: {
  fromDate: string
  toDate: string
  limit?: number
}): Promise<ComplianceReportResult> {
  const range = parseComplianceWindow(input.fromDate, input.toDate)
  if (!range.ok) return { ok: false, error: range.error }
  const report = await withTelemetry(
    "evaluatePurchaseCompliance",
    { fromDate: input.fromDate, toDate: input.toDate },
    () => _evaluatePurchaseComplianceImpl(input, range),
  )
  return { ok: true, ...report }
}

async function _evaluatePurchaseComplianceImpl(
  input: {
    fromDate: string
    toDate: string
    limit?: number
  },
  range: { from: Date; to: Date },
): Promise<ComplianceReport> {
  const { facility } = await requireFacility()
  const { from, to } = range

  const contracts = await prisma.contract.findMany({
    where: {
      ...contractsOwnedByFacility(facility.id),
      ...inForceContractWhere(),
    },
    select: {
      id: true,
      vendorId: true,
      additionalVendorIds: true,
      effectiveDate: true,
      expirationDate: true,
      pricingItems: {
        select: { vendorItemNo: true, unitPrice: true },
      },
    },
  })
  const complianceContracts: ComplianceContract[] = []
  const contractedVendorIds = new Set<string>()
  const contractSkusByVendor = new Map<string, Set<string>>()
  for (const c of contracts) {
    const priceByItem = new Map<string, number>()
    for (const p of c.pricingItems) {
      if (p.vendorItemNo) priceByItem.set(p.vendorItemNo, Number(p.unitPrice))
    }
    const approvedItems = new Set(priceByItem.keys())
    for (const vendorId of [c.vendorId, ...(c.additionalVendorIds ?? [])]) {
      contractedVendorIds.add(vendorId)
      const skus = contractSkusByVendor.get(vendorId) ?? new Set<string>()
      for (const sku of approvedItems) {
        const key = normalizeSku(sku)
        if (key) skus.add(key)
      }
      contractSkusByVendor.set(vendorId, skus)
      complianceContracts.push({
        id: c.id,
        vendorId,
        effectiveDate: c.effectiveDate,
        expirationDate: c.expirationDate ?? new Date(8.64e15),
        approvedItems,
        priceByItem,
      })
    }
  }

  const requestedLimit =
    typeof input.limit === "number" && Number.isFinite(input.limit)
      ? input.limit
      : DEFAULT_AUDIT_SAMPLE
  const auditSampleLimit = Math.max(
    0,
    Math.min(MAX_AUDIT_SAMPLE, Math.trunc(requestedLimit)),
  )

  const audits: PurchaseAudit[] = []
  let totalPurchases = 0
  let compliantCount = 0
  let criticalCount = 0
  let warningCount = 0
  let scanTruncated = false
  const byType: Record<string, number> = {}

  let cursorId: string | undefined
  for (;;) {
    const chunk = await prisma.cOGRecord.findMany({
      where: {
        facilityId: facility.id,
        transactionDate: { gte: from, lte: to },
      },
      select: {
        id: true,
        vendorId: true,
        vendorName: true,
        vendorItemNo: true,
        unitCost: true,
        quantity: true,
        transactionDate: true,
        matchStatus: true,
        contractPrice: true,
        variancePercent: true,
        uomMismatch: true,
      },
      orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
      take: SCAN_CHUNK,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    })
    if (chunk.length === 0) break

    for (const r of chunk) {
      totalPurchases += 1
      const { violations, isCompliant } = auditPurchase(
        r,
        complianceContracts,
        contractedVendorIds,
        contractSkusByVendor,
      )

      if (isCompliant) compliantCount += 1
      for (const v of violations) {
        if (v.severity === "CRITICAL") criticalCount += 1
        if (v.severity === "WARNING") warningCount += 1
        byType[v.type] = (byType[v.type] ?? 0) + 1
      }

      if (audits.length < auditSampleLimit) {
        audits.push({
          cogId: r.id,
          vendorId: r.vendorId,
          vendorName: r.vendorName,
          vendorItemNo: r.vendorItemNo,
          transactionDate: r.transactionDate.toISOString(),
          unitCost: Number(r.unitCost),
          quantity: r.quantity,
          isCompliant,
          violations,
        })
      }
    }

    if (chunk.length < SCAN_CHUNK) break
    if (totalPurchases >= SCAN_ROW_CEILING) {
      scanTruncated = true
      console.error("[evaluatePurchaseCompliance] scan ceiling hit", {
        facilityId: facility.id,
        fromDate: input.fromDate,
        toDate: input.toDate,
        scanned: totalPurchases,
      })
      break
    }
    cursorId = chunk[chunk.length - 1].id
  }

  return serialize({
    totalPurchases,
    compliantPurchases: compliantCount,
    complianceRatePct: complianceRatePercent(compliantCount, totalPurchases),
    criticalCount,
    warningCount,
    byType,
    audits,
    auditSampleLimit,
    auditSampleTruncated: totalPurchases > audits.length,
    scanTruncated,
  })
}

type CogRowForAudit = {
  vendorId: string | null
  vendorItemNo: string | null
  unitCost: unknown
  transactionDate: Date
  matchStatus?: CogMatchStatusForCompliance
  contractPrice?: unknown
  variancePercent?: unknown
  uomMismatch?: boolean
}

function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function violationFor(
  reason: ComplianceReason,
  r: CogRowForAudit,
): ComplianceViolation {
  switch (reason) {
    case "off_contract":
      return {
        type: "OFF_CONTRACT_VENDOR",
        severity: "CRITICAL",
        message: "Purchase from a vendor with no contract at this facility",
      }
    case "expired_contract":
      return {
        type: "OUT_OF_PERIOD",
        severity: "CRITICAL",
        message: "Purchase date outside contract period",
      }
    case "unapproved_item":
      return {
        type: "UNAPPROVED_ITEM",
        severity: "WARNING",
        message: r.vendorItemNo
          ? `Item ${r.vendorItemNo} is not on the contract`
          : "Item has no SKU to match against the contract",
      }
    case "uom_review":
      return {
        type: "UOM_REVIEW",
        severity: "WARNING",
        message:
          "Unit of measure differs from the contract price; needs review before it counts as compliant",
        details: {
          contractPrice: toNumberOrNull(r.contractPrice),
          actualPrice: Number(r.unitCost),
        },
      }
    case "price_variance": {
      const contractPrice = toNumberOrNull(r.contractPrice)
      const variancePct = toNumberOrNull(r.variancePercent)
      return {
        type: "PRICE_VARIANCE",
        severity: "CRITICAL",
        message:
          variancePct !== null
            ? `Paid ${variancePct.toFixed(1)}% above the contract price`
            : "Paid more than 5% above the contract price",
        details: {
          contractPrice,
          actualPrice: Number(r.unitCost),
          variancePct,
        },
      }
    }
  }
}

function auditPurchase(
  r: CogRowForAudit,
  contracts: ComplianceContract[],
  contractedVendorIds: ReadonlySet<string>,
  contractSkusByVendor: ReadonlyMap<string, ReadonlySet<string>>,
): { violations: ComplianceViolation[]; isCompliant: boolean } {
  const skuKey = normalizeSku(r.vendorItemNo)
  const fromEngine = complianceFromMatchStatus({
    matchStatus: r.matchStatus ?? "pending",
    variancePercent: toNumberOrNull(r.variancePercent),
    uomMismatch: r.uomMismatch ?? false,
    vendorHasContract: r.vendorId !== null && contractedVendorIds.has(r.vendorId),
    skuOnContract:
      r.vendorId !== null &&
      skuKey !== "" &&
      (contractSkusByVendor.get(r.vendorId)?.has(skuKey) ?? false),
  })
  const result =
    fromEngine ??
    (r.vendorId
      ? evaluatePurchaseAgainstContracts(
          {
            vendorId: r.vendorId,
            vendorItemNo: r.vendorItemNo ?? "",
            unitPrice: Number(r.unitCost),
            purchaseDate: r.transactionDate,
          },
          contracts,
        )
      : { compliant: false, reasons: ["off_contract" as const] })
  return {
    violations: result.reasons.map((reason) => violationFor(reason, r)),
    isCompliant: result.compliant,
  }
}

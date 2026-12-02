"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { serialize } from "@/lib/serialize"
import { cogPriceVarianceBand } from "@/lib/contracts/cog-variance-band"
import { withTelemetry } from "@/lib/actions/analytics/_telemetry"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"

export interface ComplianceViolation {
  type:
    | "OFF_CONTRACT_VENDOR"
    | "OUT_OF_PERIOD"
    | "UNAPPROVED_ITEM"
    | "PRICE_VARIANCE"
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
  complianceRatePct: number
  criticalCount: number
  warningCount: number
  byType: Record<string, number>
  audits: PurchaseAudit[]
  auditSampleLimit: number
  auditSampleTruncated: boolean
  scanTruncated: boolean
}

const SCAN_CHUNK = 2_000

const SCAN_ROW_CEILING = 200_000

const DEFAULT_AUDIT_SAMPLE = 500
const MAX_AUDIT_SAMPLE = 5_000

export async function evaluatePurchaseCompliance(input: {
  fromDate: string
  toDate: string
  limit?: number
}): Promise<ComplianceReport> {
  return withTelemetry(
    "evaluatePurchaseCompliance",
    { fromDate: input.fromDate, toDate: input.toDate },
    () => _evaluatePurchaseComplianceImpl(input),
  )
}

async function _evaluatePurchaseComplianceImpl(input: {
  fromDate: string
  toDate: string
  limit?: number
}): Promise<ComplianceReport> {
  const { facility } = await requireFacility()

  const from = new Date(input.fromDate)
  const to = new Date(input.toDate)

  const contracts = await prisma.contract.findMany({
    where: {
      ...contractsOwnedByFacility(facility.id),
      ...inForceContractWhere(),
    },
    select: {
      id: true,
      vendorId: true,
      effectiveDate: true,
      expirationDate: true,
      pricingItems: {
        select: { vendorItemNo: true, unitPrice: true },
      },
    },
  })
  const contractsByVendor = new Map<string, typeof contracts>()
  for (const c of contracts) {
    const arr = contractsByVendor.get(c.vendorId) ?? []
    arr.push(c)
    contractsByVendor.set(c.vendorId, arr)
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
      },
      orderBy: [{ transactionDate: "desc" }, { id: "desc" }],
      take: SCAN_CHUNK,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
    })
    if (chunk.length === 0) break

    for (const r of chunk) {
      totalPurchases += 1
      const { violations, isCompliant } = auditPurchase(r, contractsByVendor)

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
    complianceRatePct:
      totalPurchases > 0
        ? Math.round((compliantCount / totalPurchases) * 1000) / 10
        : 100,
    criticalCount,
    warningCount,
    byType,
    audits,
    auditSampleLimit,
    auditSampleTruncated: totalPurchases > audits.length,
    scanTruncated,
  })
}

type ContractsByVendor = Map<
  string,
  Array<{
    effectiveDate: Date
    expirationDate: Date
    pricingItems: Array<{ vendorItemNo: string | null; unitPrice: unknown }>
  }>
>

type CogRowForAudit = {
  vendorId: string | null
  vendorItemNo: string | null
  unitCost: unknown
  transactionDate: Date
}

function auditPurchase(
  r: CogRowForAudit,
  contractsByVendor: ContractsByVendor,
): { violations: ComplianceViolation[]; isCompliant: boolean } {
  const violations: ComplianceViolation[] = []

  const vid = r.vendorId
  const vendorContracts = vid ? contractsByVendor.get(vid) ?? [] : []
  const inPeriod = vendorContracts.filter(
    (c) =>
      new Date(c.effectiveDate) <= r.transactionDate &&
      new Date(c.expirationDate) >= r.transactionDate,
  )

  if (vendorContracts.length === 0) {
    violations.push({
      type: "OFF_CONTRACT_VENDOR",
      severity: "CRITICAL",
      message: "Purchase from a vendor with no active contract",
    })
  } else if (inPeriod.length === 0) {
    violations.push({
      type: "OUT_OF_PERIOD",
      severity: "CRITICAL",
      message: "Purchase date outside contract period",
    })
  } else {
    const itemNo = r.vendorItemNo
    const onContract = inPeriod.some((c) =>
      c.pricingItems.some((p) => p.vendorItemNo === itemNo),
    )
    if (!onContract && itemNo) {
      violations.push({
        type: "UNAPPROVED_ITEM",
        severity: "WARNING",
        message: `Item ${itemNo} not listed on the contract`,
      })
    }
    if (itemNo) {
      for (const c of inPeriod) {
        const matched = c.pricingItems.find((p) => p.vendorItemNo === itemNo)
        if (matched) {
          const v = cogPriceVarianceBand(
            Number(r.unitCost),
            Number(matched.unitPrice),
          )
          const severity: ComplianceViolation["severity"] =
            v.band === "significant_overcharge" ||
            v.band === "significant_discount"
              ? "CRITICAL"
              : v.band === "minor_overcharge" || v.band === "minor_discount"
                ? "WARNING"
                : "ACCEPTABLE"
          if (severity !== "ACCEPTABLE") {
            const direction = v.band.includes("overcharge")
              ? "overcharge"
              : "discount"
            violations.push({
              type: "PRICE_VARIANCE",
              severity,
              message: `Price variance ${v.variancePct.toFixed(1)}% (${direction})`,
              details: {
                contractPrice: Number(matched.unitPrice),
                actualPrice: Number(r.unitCost),
                variancePct: v.variancePct,
                band: v.band,
              },
            })
          }
          break
        }
      }
    }
  }

  return {
    violations,
    isCompliant: violations.every((v) => v.severity !== "CRITICAL"),
  }
}

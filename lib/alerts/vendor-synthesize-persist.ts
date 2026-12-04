import { prisma } from "@/lib/db"
import type { AlertStatus, Prisma } from "@/lib/generated/prisma/client"
import {
  contractsPrimaryOwnedByVendor,
  pendingContractDivisionVisibleWhere,
} from "@/lib/actions/contracts-vendor-auth"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import { openPeriodTierProgress } from "@/lib/contracts/open-period-tier-progress"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import type { SynthExistingAlert } from "@/lib/alerts/synthesizer"
import {
  SUBMISSION_DECISION_ALERT_DAYS,
  synthesizeVendorAlerts,
  type VendorSynthContract,
  type VendorSynthSubmission,
  type VendorSynthTierProgress,
} from "@/lib/alerts/vendor-synthesizer"

const OPEN_ALERT_STATUSES: AlertStatus[] = ["new_alert", "read"]
const TIER_PROGRESS_CONCURRENCY = 4
const DAY_MS = 24 * 60 * 60 * 1000

export interface VendorSynthesisResult {
  created: number
  updated: number
  resolved: number
}

export async function runAlertSynthesisForVendor(
  vendorId: string,
  divisionIds: string[] | undefined,
  now: Date = new Date(),
): Promise<VendorSynthesisResult> {
  const [contractRows, submissionRows, existingRows] = await Promise.all([
    prisma.contract.findMany({
      where: { AND: [contractsPrimaryOwnedByVendor(vendorId, divisionIds), inForceContractWhere(now)] },
      include: {
        facility: { select: { name: true } },
        productCategory: { select: { name: true } },
        contractFacilities: { select: { facilityId: true } },
        terms: {
          include: { tiers: { orderBy: { tierNumber: "asc" } } },
          orderBy: { createdAt: "asc" },
        },
      },
    }),
    prisma.pendingContract.findMany({
      where: {
        vendorId,
        AND: [pendingContractDivisionVisibleWhere(divisionIds)],
        status: { in: ["approved", "rejected", "revision_requested"] },
        reviewedAt: { gte: new Date(now.getTime() - SUBMISSION_DECISION_ALERT_DAYS * DAY_MS) },
      },
      select: {
        id: true,
        contractName: true,
        facilityName: true,
        status: true,
        reviewedAt: true,
        reviewNotes: true,
        vendorDivisionId: true,
      },
    }),
    prisma.alert.findMany({
      where: {
        vendorId,
        portalType: "vendor",
        status: { in: ["new_alert", "read", "dismissed"] },
      },
      select: {
        id: true,
        alertType: true,
        contractId: true,
        vendorId: true,
        metadata: true,
        status: true,
        title: true,
        description: true,
        severity: true,
      },
    }),
  ])

  const tiered = contractRows.filter((c) => c.terms.some((t) => t.tiers.length > 0))
  const tierResults = await mapInBatchesSettled(tiered, TIER_PROGRESS_CONCURRENCY, async (c) => {
    const projection = await loadContractOpenPeriodProjection(c, null, now, "contract")
    return openPeriodTierProgress(c, projection, now, now)
  })
  const tierByContract = new Map<string, VendorSynthTierProgress>()
  const failedContractIds = new Set<string>()
  for (const r of tierResults) {
    if (!r.ok) {
      console.error("[runAlertSynthesisForVendor:tier]", r.error, { vendorId, contractId: r.item.id })
      failedContractIds.add(r.item.id)
      continue
    }
    const p = r.value
    if (!p || p.nextTierNumber === null || p.nextTierThreshold === null) continue
    tierByContract.set(r.item.id, {
      tierSpend: p.tierSpend,
      nextTierNumber: p.nextTierNumber,
      nextTierThreshold: p.nextTierThreshold,
      spendGap: p.spendGap,
      payableStep: p.stepKind === "payable_step",
      periodEnd: p.periodEnd,
    })
  }

  const contracts: VendorSynthContract[] = contractRows.map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    effectiveDate: c.effectiveDate,
    expirationDate: c.expirationDate,
    facilityName: c.facility?.name ?? null,
    tier: tierByContract.get(c.id) ?? null,
  }))

  const submissions: VendorSynthSubmission[] = submissionRows.flatMap((s) =>
    s.reviewedAt && (s.status === "approved" || s.status === "rejected" || s.status === "revision_requested")
      ? [
          {
            id: s.id,
            contractName: s.contractName,
            facilityName: s.facilityName,
            status: s.status,
            reviewedAt: s.reviewedAt,
            reviewNotes: s.reviewNotes,
            vendorDivisionId: s.vendorDivisionId,
          },
        ]
      : [],
  )

  const existingAlerts: SynthExistingAlert[] = existingRows.map((a) => ({
    id: a.id,
    alertType: a.alertType,
    contractId: a.contractId,
    vendorId: a.vendorId,
    metadata: (a.metadata ?? {}) as Record<string, unknown>,
    status: a.status,
    title: a.title,
    description: a.description,
    severity: a.severity,
  }))

  const result = synthesizeVendorAlerts({
    vendorId,
    now,
    contracts,
    submissions,
    existingAlerts,
    tierBasisUnavailableContractIds: failedContractIds,
  })

  if (result.toCreate.length > 0 || result.toUpdate.length > 0 || result.toResolve.length > 0) {
    await prisma.$transaction(
      [
        prisma.alert.createMany({
          data: result.toCreate.map((a) => ({
            portalType: a.portalType,
            alertType: a.alertType,
            title: a.title,
            description: a.description,
            severity: a.severity,
            facilityId: null,
            contractId: a.contractId ?? null,
            vendorId: a.vendorId,
            actionLink: a.actionLink,
            metadata: a.metadata as Prisma.InputJsonValue,
          })),
        }),
        ...result.toUpdate.map((u) =>
          prisma.alert.updateMany({
            where: { id: u.id, vendorId, portalType: "vendor", status: { in: OPEN_ALERT_STATUSES } },
            data: {
              title: u.title,
              description: u.description,
              severity: u.severity,
              metadata: u.metadata as Prisma.InputJsonValue,
            },
          }),
        ),
        prisma.alert.updateMany({
          where: {
            id: { in: result.toResolve },
            vendorId,
            portalType: "vendor",
            status: { in: OPEN_ALERT_STATUSES },
          },
          data: { status: "resolved", resolvedAt: now },
        }),
      ],
      { timeout: 60_000, maxWait: 10_000 },
    )
  }

  return {
    created: result.toCreate.length,
    updated: result.toUpdate.length,
    resolved: result.toResolve.length,
  }
}

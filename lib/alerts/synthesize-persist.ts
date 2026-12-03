import { prisma } from "@/lib/db"
import type { AlertStatus, Prisma } from "@/lib/generated/prisma/client"
import { logAudit } from "@/lib/audit"
import {
  synthesizeAlertsForFacility,
  type SynthBundle,
  type SynthCogRecord,
  type SynthContract,
  type SynthRebate,
  type SynthExistingAlert,
  type SynthTier,
} from "@/lib/alerts/synthesizer"
import { resolveExpiringWindowDays } from "@/lib/alerts/expiring-window"
import { computeBundleStatus } from "@/lib/contracts/bundle-compute"
import { toDisplayRebateValue } from "@/lib/contracts/rebate-value-normalize"
import { deriveBundleShortfalls } from "@/lib/contracts/bundle-shortfalls"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { inForceContractWhere } from "@/lib/contracts/lifecycle-status"
import { loadContractOpenPeriodProjection } from "@/lib/contracts/open-period-projection"
import {
  openPeriodLadderTerm,
  openPeriodTierProgress,
} from "@/lib/contracts/open-period-tier-progress"
import type { AccrualContract } from "@/lib/contracts/accrual-timeline/types"
import { mapInBatchesSettled } from "@/lib/utils/map-in-batches"
import { loadInvoiceFindings } from "@/lib/alerts/invoice-pricing-alerts"

export interface SynthesizePersistResult {
  created: number
  updated: number
  resolved: number
}

const OPEN_ALERT_STATUSES: AlertStatus[] = ["new_alert", "read"]

const TIER_PROGRESS_CONCURRENCY = 4

interface ContractTierBasis {
  tierSpend: number
  nextStepPayable: boolean
  targetTierNumber: number | null
  periodEnd: string
  term: AccrualContract["terms"][number]
}

export interface OpenPeriodTierBasis {
  basis: Map<string, ContractTierBasis>
  failedContractIds: Set<string>
}

export async function loadOpenPeriodTierBasis(
  facilityId: string,
  asOf: Date,
): Promise<OpenPeriodTierBasis> {
  const contracts: AccrualContract[] = await prisma.contract.findMany({
    where: {
      AND: [
        contractsOwnedByFacility(facilityId),
        inForceContractWhere(asOf),
        { terms: { some: { tiers: { some: {} } } } },
      ],
    },
    include: {
      productCategory: { select: { name: true } },
      contractFacilities: { select: { facilityId: true } },
      terms: {
        include: { tiers: { orderBy: { tierNumber: "asc" } } },
        orderBy: { createdAt: "asc" },
      },
    },
  })
  const basis = new Map<string, ContractTierBasis>()
  const failedContractIds = new Set<string>()
  const results = await mapInBatchesSettled(contracts, TIER_PROGRESS_CONCURRENCY, async (c) => {
    const projection = await loadContractOpenPeriodProjection(c, facilityId, asOf)
    const progress = openPeriodTierProgress(c, projection, asOf, null)
    const term = openPeriodLadderTerm(c.terms, projection)
    return progress && term
      ? {
          tierSpend: progress.tierSpend,
          nextStepPayable: progress.stepKind === "payable_step",
          targetTierNumber: progress.nextTierNumber,
          periodEnd: progress.periodEnd,
          term,
        }
      : null
  })
  for (const r of results) {
    if (!r.ok) {
      console.error("[loadOpenPeriodTierBasis]", r.error, { facilityId, contractId: r.item.id })
      failedContractIds.add(r.item.id)
      continue
    }
    if (r.value) basis.set(r.item.id, r.value)
  }
  return { basis, failedContractIds }
}

export async function runAlertSynthesisForFacility(
  facilityId: string,
  opts?: { auditUserId?: string },
): Promise<SynthesizePersistResult> {
  const [
    cogRows,
    contractRows,
    rebateRows,
    existingRows,
    bundleRows,
    alertSettingsRows,
    invoiceFindings,
  ] = await Promise.all([
    prisma.cOGRecord.findMany({
      where: { facilityId },
      select: {
        id: true,
        poNumber: true,
        vendorId: true,
        vendorName: true,
        inventoryNumber: true,
        inventoryDescription: true,
        unitCost: true,
        quantity: true,
        extendedPrice: true,
        contractPrice: true,
        matchStatus: true,
        transactionDate: true,
      },
    }),
    prisma.contract.findMany({
      where: contractsOwnedByFacility(facilityId),
      select: {
        id: true,
        name: true,
        status: true,
        effectiveDate: true,
        expirationDate: true,
        annualValue: true,
        vendorId: true,
        additionalVendorIds: true,
        vendor: { select: { name: true } },
      },
    }),
    prisma.rebate.findMany({
      where: {
        contract: {
          OR: [
            { facilityId },
            { contractFacilities: { some: { facilityId } } },
          ],
        },
      },
      select: {
        id: true,
        contractId: true,
        payPeriodStart: true,
        payPeriodEnd: true,
        rebateEarned: true,
        rebateCollected: true,
        collectionDate: true,
        contract: {
          select: {
            name: true,
            vendorId: true,
            vendor: { select: { name: true } },
          },
        },
      },
    }),
    prisma.alert.findMany({
      where: {
        facilityId,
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
    prisma.tieInBundle.findMany({
      where: {
        primaryContract: {
          OR: [
            { facilityId },
            { contractFacilities: { some: { facilityId } } },
          ],
        },
      },
      include: {
        primaryContract: {
          select: { id: true, name: true },
        },
        members: {
          include: {
            contract: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.renewalAlertSettings.findMany({
      where: {
        user: {
          members: {
            some: { organization: { facility: { id: facilityId } } },
          },
        },
      },
      select: {
        expirationAlertDays: true,
        renewalReminderDaysBefore: true,
      },
    }),
    loadInvoiceFindings(facilityId),
  ])

  const cogRecords: SynthCogRecord[] = cogRows.map((r) => ({
    id: r.id,
    poNumber: r.poNumber,
    vendorId: r.vendorId,
    vendorName: r.vendorName,
    inventoryNumber: r.inventoryNumber,
    inventoryDescription: r.inventoryDescription,
    unitCost: Number(r.unitCost),
    quantity: r.quantity,
    extendedPrice: r.extendedPrice === null ? null : Number(r.extendedPrice),
    contractPrice: r.contractPrice === null ? null : Number(r.contractPrice),
    matchStatus: r.matchStatus,
    transactionDate: r.transactionDate,
  }))

  const now = new Date()
  const { basis: tierBasis, failedContractIds } = await loadOpenPeriodTierBasis(facilityId, now)

  const contracts: SynthContract[] = contractRows.map((c) => {
    const basis = tierBasis.get(c.id)
    const ladderTerm = basis?.term
    const tiers: SynthTier[] = ladderTerm
      ? ladderTerm.tiers.map((tier) => ({
          tierNumber: tier.tierNumber,
          spendMin: Number(tier.spendMin),
          spendMax: tier.spendMax === null ? null : Number(tier.spendMax),
          rebateValue: toDisplayRebateValue(
            String(tier.rebateType ?? "percent_of_spend"),
            Number(tier.rebateValue),
          ),
          rebateType: String(tier.rebateType ?? "percent_of_spend"),
        }))
      : []
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      expirationDate: c.expirationDate,
      annualValue: Number(c.annualValue),
      vendorId: c.vendorId,
      vendorName: c.vendor?.name ?? "Unknown vendor",
      currentSpend: basis?.tierSpend ?? 0,
      nextStepPayable: basis?.nextStepPayable ?? false,
      targetTierNumber: basis?.targetTierNumber ?? null,
      tiers,
      tierPeriodEnd: basis ? new Date(basis.periodEnd) : null,
    }
  })

  const rebates: SynthRebate[] = rebateRows.map((r) => ({
    id: r.id,
    contractId: r.contractId,
    contractName: r.contract?.name ?? "Unknown contract",
    vendorId: r.contract?.vendorId ?? "",
    vendorName: r.contract?.vendor?.name ?? "Unknown vendor",
    payPeriodStart: r.payPeriodStart,
    payPeriodEnd: r.payPeriodEnd,
    rebateEarned: Number(r.rebateEarned),
    rebateCollected: Number(r.rebateCollected),
    collectionDate: r.collectionDate,
  }))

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

  const bundles: SynthBundle[] = []
  for (const b of bundleRows) {
    const anyMinimum = b.members.some(
      (m) => m.minimumSpend != null && Number(m.minimumSpend) > 0,
    )
    if (!anyMinimum) continue
    const status = await computeBundleStatus(prisma, b.id, facilityId)
    if (!status) continue
    const result = deriveBundleShortfalls({
      bundleId: b.id,
      bundleLabel: b.primaryContract.name,
      members: b.members.map((m) => ({
        contractId: m.contractId,
        vendorId: m.vendorId,
        minimumSpend: m.minimumSpend == null ? null : Number(m.minimumSpend),
        contractName: m.contract?.name ?? null,
        vendorName: null,
      })),
      status,
    })
    bundles.push({
      bundleId: b.id,
      bundleLabel: b.primaryContract.name,
      primaryContractId: b.primaryContractId,
      complianceMode: b.complianceMode,
      members: result.members.map((m) => ({
        entityId: m.entityId,
        entityName: m.entityName,
        currentSpend: m.currentSpend,
        minimumSpend: m.minimumSpend,
      })),
    })
  }

  const result = synthesizeAlertsForFacility({
    facilityId,
    now,
    cogRecords,
    contracts,
    rebates,
    paymentSchedules: [],
    bundles,
    existingAlerts,
    expiringWindowDays: resolveExpiringWindowDays(alertSettingsRows),
    tierBasisUnavailableContractIds: failedContractIds,
    invoiceFindings,
  })

  if (
    result.toCreate.length > 0 ||
    result.toUpdate.length > 0 ||
    result.toResolve.length > 0
  ) {
    await prisma.$transaction(
      [
        prisma.alert.createMany({
          data: result.toCreate.map((a) => ({
            portalType: a.portalType,
            alertType: a.alertType,
            title: a.title,
            description: a.description,
            severity: a.severity,
            facilityId: a.facilityId,
            contractId: a.contractId ?? null,
            vendorId: a.vendorId ?? null,
            actionLink: a.actionLink ?? null,
            metadata: a.metadata as Prisma.InputJsonValue,
          })),
        }),
        ...result.toUpdate.map((u) =>
          prisma.alert.updateMany({
            where: {
              id: u.id,
              facilityId,
              status: { in: OPEN_ALERT_STATUSES },
            },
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
            facilityId,
            status: { in: OPEN_ALERT_STATUSES },
          },
          data: { status: "resolved", resolvedAt: now },
        }),
      ],
      { timeout: 60_000, maxWait: 10_000 },
    )
  }

  if (opts?.auditUserId) {
    await logAudit({
      userId: opts.auditUserId,
      action: "alerts.synthesized",
      entityType: "alert",
      metadata: {
        created: result.toCreate.length,
        updated: result.toUpdate.length,
        resolved: result.toResolve.length,
      },
    })
  }

  return {
    created: result.toCreate.length,
    updated: result.toUpdate.length,
    resolved: result.toResolve.length,
  }
}

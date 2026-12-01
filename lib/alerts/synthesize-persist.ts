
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
import { hasSpendDollarTierLadder } from "@/lib/contracts/tier-metric"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { contractVendorIds } from "@/lib/contracts/contract-vendor-ids"
import { termScopedSpendWhere } from "@/lib/contracts/term-scoped-spend-filter"
import { facilityCogCategoryUniverse } from "@/lib/contracts/cog-category-universe"

export interface SynthesizePersistResult {
  created: number
  updated: number
  resolved: number
}

const OPEN_ALERT_STATUSES: AlertStatus[] = ["new_alert", "read"]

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
        terms: {
          orderBy: { createdAt: "asc" },
          select: {
            termType: true,
            appliesTo: true,
            categories: true,
            evaluationPeriod: true,
            effectiveStart: true,
            effectiveEnd: true,
            tiers: {
              select: {
                tierNumber: true,
                spendMin: true,
                spendMax: true,
                rebateValue: true,
                rebateType: true,
              },
            },
          },
        },
      },
    }),
    prisma.rebate.findMany({
      where: {
        collectionDate: null,
        payPeriodEnd: { lte: new Date() },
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
  const ladderTerms = contractRows.map((c) =>
    c.terms.find((t) => hasSpendDollarTierLadder(t)),
  )
  const cogCategoryUniverse = ladderTerms.some((t) => t !== undefined)
    ? await facilityCogCategoryUniverse(facilityId)
    : []
  const ladderSpend = await Promise.all(
    contractRows.map(async (c, i) => {
      const term = ladderTerms[i]
      if (!term) return 0
      const agg = await prisma.cOGRecord.aggregate({
        where: termScopedSpendWhere({
          facilityId,
          vendorIds: contractVendorIds(c),
          term,
          contract: c,
          cogCategoryUniverse,
          asOf: now,
        }),
        _sum: { extendedPrice: true },
      })
      return Number(agg._sum.extendedPrice ?? 0)
    }),
  )

  const contracts: SynthContract[] = contractRows.map((c, i) => {
    const ladderTerm = ladderTerms[i]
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
      currentSpend: ladderSpend[i] ?? 0,
      tiers,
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

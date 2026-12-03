import { prisma } from "@/lib/db"
import type { AlertStatus, Prisma } from "@/lib/generated/prisma/client"
import {
  synthesizePricingErrorAlerts,
  type SynthExistingAlert,
  type SynthInvoiceFinding,
  type SynthResult,
} from "@/lib/alerts/synthesizer"
import { AWAITING_REVIEW_STATUSES } from "@/lib/invoices/status"
import { invoiceValidationTotals, isInvoiceLevelFlag } from "@/lib/invoices/validation"
import { roundToCents } from "@/lib/money/round"

const OPEN_ALERT_STATUSES: AlertStatus[] = ["new_alert", "read"]

export async function loadInvoiceFindings(facilityId: string): Promise<SynthInvoiceFinding[]> {
  const invoices = await prisma.invoice.findMany({
    where: {
      facilityId,
      status: { in: [...AWAITING_REVIEW_STATUSES] },
      disputeStatus: { in: ["none", "disputed"] },
      validatedAt: { not: null },
      OR: [
        { validationFlags: { isEmpty: false } },
        { lineItems: { some: { validationFlags: { isEmpty: false } } } },
      ],
    },
    select: {
      id: true,
      invoiceNumber: true,
      vendorId: true,
      validationFlags: true,
      vendor: { select: { name: true } },
      lineItems: {
        select: {
          totalLineCost: true,
          invoiceQuantity: true,
          contractPrice: true,
          varianceAmount: true,
          poExcessAmount: true,
          validationFlags: true,
        },
      },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })

  return invoices.map((inv) => {
    const totals = invoiceValidationTotals(
      inv.lineItems.map((li) => ({
        totalLineCost: Number(li.totalLineCost),
        invoiceQuantity: li.invoiceQuantity,
        contractPrice: li.contractPrice === null ? null : Number(li.contractPrice),
        varianceAmount: li.varianceAmount === null ? null : Number(li.varianceAmount),
        poExcessAmount: Number(li.poExcessAmount),
        flags: li.validationFlags,
      })),
    )
    return {
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      vendorId: inv.vendorId,
      vendorName: inv.vendor.name,
      flags: [...totals.lineFlags, ...inv.validationFlags.filter(isInvoiceLevelFlag)],
      overcharge: totals.overcharge,
      undercharge: roundToCents(Math.max(0, totals.overcharge - totals.priceVariance)),
      overPoAmount: totals.overPoAmount,
      billedOver: totals.billedOver,
      offContractAmount: totals.offContractAmount,
    }
  })
}

export async function applyAlertSynthesis(
  facilityId: string,
  result: SynthResult,
  now: Date,
): Promise<void> {
  if (
    result.toCreate.length === 0 &&
    result.toUpdate.length === 0 &&
    result.toResolve.length === 0
  ) {
    return
  }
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
          where: { id: u.id, facilityId, status: { in: OPEN_ALERT_STATUSES } },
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

export async function syncPricingErrorAlerts(facilityId: string): Promise<{
  created: number
  updated: number
  resolved: number
}> {
  const [invoiceFindings, existingRows] = await Promise.all([
    loadInvoiceFindings(facilityId),
    prisma.alert.findMany({
      where: {
        facilityId,
        portalType: "facility",
        alertType: "pricing_error",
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
  const result = synthesizePricingErrorAlerts({ facilityId, invoiceFindings, existingAlerts })
  await applyAlertSynthesis(facilityId, result, new Date())
  return {
    created: result.toCreate.length,
    updated: result.toUpdate.length,
    resolved: result.toResolve.length,
  }
}

export async function syncPricingErrorAlertsSafely(
  label: string,
  facilityId: string,
): Promise<void> {
  try {
    await syncPricingErrorAlerts(facilityId)
  } catch (err) {
    console.error(`[${label}] pricing alert sync failed`, err, { facilityId })
  }
}

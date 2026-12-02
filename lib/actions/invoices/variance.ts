"use server"

import { prisma } from "@/lib/db"
import { requireFacility } from "@/lib/actions/auth"
import { requireCanMutate } from "@/lib/actions/auth-permissions"
import {
  computeInvoiceVariances,
  type InvoiceLineForVariance,
} from "@/lib/data-pipeline/invoice-variance"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { engineEligibleContractOnDateWhere } from "@/lib/contracts/lifecycle-status"

type Direction = "overcharge" | "undercharge" | "at_price"

function directionFor(actualPrice: number, contractPrice: number): Direction {
  if (actualPrice > contractPrice) return "overcharge"
  if (actualPrice < contractPrice) return "undercharge"
  return "at_price"
}

export async function recomputeInvoiceVariance(invoiceId: string): Promise<{
  variancesWritten: number
}> {
  const { facility } = await requireFacility()
  await requireCanMutate()

  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId, facilityId: facility.id },
    select: {
      id: true,
      vendorId: true,
      invoiceDate: true,
      lineItems: {
        select: {
          id: true,
          vendorItemNo: true,
          invoicePrice: true,
          invoiceQuantity: true,
        },
      },
    },
  })
  if (!invoice) {
    throw new Error("Invoice not found")
  }

  const lineItemIds = invoice.lineItems.map((li) => li.id)

  const normalizedItemNos = new Set(
    invoice.lineItems
      .map((li) => normalizeSku(li.vendorItemNo))
      .filter((k) => k.length > 0)
  )

  if (normalizedItemNos.size === 0) {
    await prisma.invoicePriceVariance.deleteMany({
      where: { invoiceLineItemId: { in: lineItemIds } },
    })
    return { variancesWritten: 0 }
  }

  const pricingRows = await prisma.contractPricing.findMany({
    where: {
      contract: {
        OR: [
          { vendorId: invoice.vendorId },
          { additionalVendorIds: { has: invoice.vendorId } },
        ],
        ...engineEligibleContractOnDateWhere(invoice.invoiceDate),
        facilityId: facility.id,
      },
    },
    select: { contractId: true, vendorItemNo: true, unitPrice: true },
    orderBy: [
      { effectiveDate: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ],
  })

  const priceLookup = new Map<string, number>()
  const contractByVendorItem = new Map<string, string>()
  for (const p of pricingRows) {
    const sku = normalizeSku(p.vendorItemNo)
    if (!sku || !normalizedItemNos.has(sku)) continue
    const key = `${p.contractId}::${sku}`
    if (!priceLookup.has(key)) {
      priceLookup.set(key, Number(p.unitPrice))
    }
    if (!contractByVendorItem.has(sku)) {
      contractByVendorItem.set(sku, p.contractId)
    }
  }

  const linesForVariance: InvoiceLineForVariance[] = []
  for (const li of invoice.lineItems) {
    const sku = normalizeSku(li.vendorItemNo)
    if (!sku) continue
    const contractId = contractByVendorItem.get(sku)
    if (!contractId) continue
    linesForVariance.push({
      id: li.id,
      contractId,
      vendorItemNo: sku,
      invoicePrice: Number(li.invoicePrice),
      invoiceQuantity: li.invoiceQuantity,
    })
  }

  const rows = computeInvoiceVariances({
    lineItems: linesForVariance,
    priceLookup,
  })

  let variancesWritten = 0
  await prisma.$transaction(
    async (tx) => {
      for (const row of rows) {
        const direction = directionFor(row.actualPrice, row.contractPrice)
        await tx.invoicePriceVariance.upsert({
          where: { invoiceLineItemId: row.invoiceLineItemId },
          create: {
            invoiceLineItemId: row.invoiceLineItemId,
            contractId: row.contractId,
            contractPrice: row.contractPrice,
            actualPrice: row.actualPrice,
            variancePercent: row.variancePercent,
            severity: row.severity,
            direction,
            dollarImpact: row.variance,
          },
          update: {
            contractId: row.contractId,
            contractPrice: row.contractPrice,
            actualPrice: row.actualPrice,
            variancePercent: row.variancePercent,
            severity: row.severity,
            direction,
            dollarImpact: row.variance,
          },
        })
        variancesWritten++
      }

      await tx.invoicePriceVariance.deleteMany({
        where: {
          invoiceLineItemId: {
            in: lineItemIds,
            notIn: rows.map((r) => r.invoiceLineItemId),
          },
        },
      })
    },
    { timeout: 30_000 },
  )

  return { variancesWritten }
}

export async function recomputeAllInvoiceVariances(): Promise<{
  invoicesProcessed: number
  totalVariancesWritten: number
}> {
  const { facility } = await requireFacility()

  const invoices = await prisma.invoice.findMany({
    where: { facilityId: facility.id },
    select: { id: true },
    orderBy: { invoiceDate: "desc" },
  })

  let invoicesProcessed = 0
  let totalVariancesWritten = 0
  for (const { id } of invoices) {
    const { variancesWritten } = await recomputeInvoiceVariance(id)
    invoicesProcessed++
    totalVariancesWritten += variancesWritten
  }

  return { invoicesProcessed, totalVariancesWritten }
}

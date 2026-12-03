import { prisma } from "@/lib/db"
import { Prisma } from "@/lib/generated/prisma/client"
import { skuKeySql } from "@/lib/divisions/visible-pricing-items"
import { contractsOwnedByFacility } from "@/lib/actions/contracts-auth"
import { engineEligibleContractOnDateWhere } from "@/lib/contracts/lifecycle-status"
import { normalizeSku } from "@/lib/contracts/normalize-sku"
import { roundToCents } from "@/lib/money/round"
import { VOID_STATUS } from "@/lib/invoices/status"
import {
  findDuplicate,
  hasEarlierSameNumber,
  invoiceValidationTotals,
  statedTotalMismatch,
  validateInvoiceLines,
  type DuplicateFinding,
  type InvoiceLevelFlag,
  type InvoiceValidationTotals,
  type LineValidation,
  type PricingCandidate,
} from "@/lib/invoices/validation"

export interface ValidatedInvoiceLine extends LineValidation {
  inventoryDescription: string
  vendorItemNo: string | null
  uom: string | null
  invoicePrice: number
  invoiceQuantity: number
  totalLineCost: number
  isFlagged: boolean
  notes: string | null
}

export interface InvoiceValidationResult {
  invoiceId: string
  invoiceNumber: string
  vendorId: string
  poNumber: string | null
  invoiceFlags: InvoiceLevelFlag[]
  duplicateOf: DuplicateFinding | null
  statedTotal: number | null
  computedTotal: number
  totalMismatch: number | null
  lineItems: ValidatedInvoiceLine[]
  totals: InvoiceValidationTotals
  discrepancyCount: number
  savedResultStale: boolean
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v) => b.includes(v))
}

function sameMoney(stored: { toString(): string } | null, computed: number | null): boolean {
  if (stored === null || computed === null) return stored === null && computed === null
  return Math.abs(Number(stored) - computed) < 0.005
}

export class InvoiceNotFoundError extends Error {
  constructor() {
    super("Invoice not found")
    this.name = "InvoiceNotFoundError"
  }
}

export async function loadPricingBySku(input: {
  facilityId: string
  vendorId: string
  invoiceDate: Date
  skus: ReadonlySet<string>
}): Promise<Map<string, PricingCandidate[]>> {
  const bySku = new Map<string, PricingCandidate[]>()
  if (input.skus.size === 0) return bySku
  const contracts = await prisma.contract.findMany({
    where: {
      AND: [
        contractsOwnedByFacility(input.facilityId),
        {
          OR: [
            { vendorId: input.vendorId },
            { additionalVendorIds: { has: input.vendorId } },
          ],
        },
        engineEligibleContractOnDateWhere(input.invoiceDate),
      ],
    },
    select: { id: true },
  })
  if (contracts.length === 0) return bySku
  const skuKey = skuKeySql(Prisma.sql`cp."vendorItemNo"`)
  const matched = await prisma.$queryRaw<{ id: string }[]>`
    SELECT cp.id
    FROM contract_pricing cp
    WHERE cp."contractId" IN (${Prisma.join(contracts.map((c) => c.id))})
      AND ${skuKey} IN (${Prisma.join([...input.skus])})
  `
  if (matched.length === 0) return bySku
  const rows = await prisma.contractPricing.findMany({
    where: { id: { in: matched.map((m) => m.id) } },
    select: {
      contractId: true,
      vendorItemNo: true,
      unitPrice: true,
      uom: true,
      contract: { select: { name: true, effectiveDate: true } },
    },
    orderBy: [{ effectiveDate: { sort: "desc", nulls: "last" } }, { id: "asc" }],
  })
  const seen = new Set<string>()
  for (const row of rows) {
    const sku = normalizeSku(row.vendorItemNo)
    if (!sku || !input.skus.has(sku)) continue
    const key = `${row.contractId}::${sku}`
    if (seen.has(key)) continue
    seen.add(key)
    const list = bySku.get(sku) ?? []
    list.push({
      contractId: row.contractId,
      contractName: row.contract.name,
      unitPrice: Number(row.unitPrice),
      uom: row.uom,
      contractEffectiveDate: row.contract.effectiveDate,
    })
    bySku.set(sku, list)
  }
  return bySku
}

export async function computeInvoiceValidation(
  invoiceId: string,
  facilityId: string,
): Promise<InvoiceValidationResult> {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId, facilityId },
    include: {
      lineItems: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
      purchaseOrder: {
        select: {
          id: true,
          poNumber: true,
          contractId: true,
          lineItems: {
            select: {
              vendorItemNo: true,
              quantity: true,
              unitPrice: true,
              uom: true,
              contractId: true,
            },
          },
        },
      },
    },
  })
  if (!invoice) throw new InvoiceNotFoundError()

  const skus = new Set(
    invoice.lineItems.map((li) => normalizeSku(li.vendorItemNo)).filter((k) => k.length > 0),
  )
  const earlierWhere = {
    OR: [
      { createdAt: { lt: invoice.createdAt } },
      { createdAt: invoice.createdAt, id: { lt: invoice.id } },
    ],
  }

  const [pricingBySku, earlierPoLines, sameVendorInvoices] = await Promise.all([
    loadPricingBySku({
      facilityId,
      vendorId: invoice.vendorId,
      invoiceDate: invoice.invoiceDate,
      skus,
    }),
    invoice.purchaseOrderId
      ? prisma.invoiceLineItem.findMany({
          where: {
            invoice: {
              AND: [
                {
                  facilityId,
                  purchaseOrderId: invoice.purchaseOrderId,
                  id: { not: invoice.id },
                  status: { notIn: ["draft", VOID_STATUS] },
                },
                earlierWhere,
              ],
            },
          },
          select: {
            vendorItemNo: true,
            invoiceQuantity: true,
            invoicePrice: true,
            uom: true,
            invoice: {
              select: {
                id: true,
                invoiceNumber: true,
                vendorId: true,
                createdAt: true,
                validationFlags: true,
              },
            },
          },
        })
      : Promise.resolve([]),
    prisma.invoice.findMany({
      where: {
        AND: [
          {
            facilityId,
            vendorId: invoice.vendorId,
            id: { not: invoice.id },
            status: { not: VOID_STATUS },
          },
          earlierWhere,
        ],
      },
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        totalInvoiceCost: true,
        createdAt: true,
        purchaseOrderId: true,
      },
    }),
  ])

  const lineResults = validateInvoiceLines({
    lines: invoice.lineItems.map((li) => ({
      id: li.id,
      vendorItemNo: li.vendorItemNo,
      invoicePrice: Number(li.invoicePrice),
      invoiceQuantity: li.invoiceQuantity,
      uom: li.uom,
    })),
    pricingBySku,
    po: invoice.purchaseOrder
      ? {
          contractId: invoice.purchaseOrder.contractId,
          lines: invoice.purchaseOrder.lineItems.map((pl) => ({
            vendorItemNo: pl.vendorItemNo,
            quantity: pl.quantity,
            unitPrice: Number(pl.unitPrice),
            uom: pl.uom,
            contractId: pl.contractId,
          })),
        }
      : null,
    earlierPoBilling: earlierPoLines
      .filter((l) =>
        l.invoice.vendorId === invoice.vendorId
          ? !hasEarlierSameNumber(l.invoice, sameVendorInvoices)
          : !l.invoice.validationFlags.includes("duplicate_invoice"),
      )
      .map((l) => ({
        vendorItemNo: l.vendorItemNo,
        invoiceQuantity: l.invoiceQuantity,
        invoicePrice: Number(l.invoicePrice),
        uom: l.uom,
      })),
  })

  const lineItems: ValidatedInvoiceLine[] = invoice.lineItems.map((li, i) => ({
    ...lineResults[i]!,
    inventoryDescription: li.inventoryDescription,
    vendorItemNo: li.vendorItemNo,
    uom: li.uom,
    invoicePrice: Number(li.invoicePrice),
    invoiceQuantity: li.invoiceQuantity,
    totalLineCost: Number(li.totalLineCost),
    isFlagged: li.isFlagged,
    notes: li.notes,
  }))

  const duplicateOf = findDuplicate(
    {
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      invoiceDate: invoice.invoiceDate,
      totalInvoiceCost: Number(invoice.totalInvoiceCost ?? 0),
      createdAt: invoice.createdAt,
      purchaseOrderId: invoice.purchaseOrderId,
    },
    sameVendorInvoices.map((o) => ({
      id: o.id,
      invoiceNumber: o.invoiceNumber,
      invoiceDate: o.invoiceDate,
      totalInvoiceCost: Number(o.totalInvoiceCost ?? 0),
      createdAt: o.createdAt,
      purchaseOrderId: o.purchaseOrderId,
    })),
  )

  const computedTotal = roundToCents(
    lineItems.reduce((sum, li) => sum + li.totalLineCost, 0) +
      Number(invoice.taxAmount) +
      Number(invoice.shippingAmount) -
      Number(invoice.discountAmount),
  )
  const statedTotal = invoice.statedTotal === null ? null : Number(invoice.statedTotal)
  const totalMismatch =
    lineItems.length > 0 ? statedTotalMismatch(statedTotal, computedTotal) : null

  const invoiceFlags: InvoiceLevelFlag[] = []
  if (duplicateOf) invoiceFlags.push(duplicateOf.kind)
  if (totalMismatch !== null) invoiceFlags.push("total_mismatch")

  const totals = invoiceValidationTotals(
    lineItems.map((li) => ({
      totalLineCost: li.totalLineCost,
      invoiceQuantity: li.invoiceQuantity,
      contractPrice: li.contractPrice,
      varianceAmount: li.varianceAmount,
      poExcessAmount: li.poExcessAmount,
      flags: li.flags,
    })),
  )

  const savedResultStale =
    invoice.validatedAt !== null &&
    (!sameSet(invoice.validationFlags, invoiceFlags) ||
      invoice.lineItems.some((li, i) => {
        const computed = lineResults[i]!
        return (
          !sameSet(li.validationFlags, computed.flags) ||
          !sameMoney(li.contractPrice, computed.contractPrice) ||
          !sameMoney(li.varianceAmount, computed.varianceAmount) ||
          !sameMoney(li.poExcessAmount, computed.poExcessAmount)
        )
      }))

  return {
    savedResultStale,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    vendorId: invoice.vendorId,
    poNumber: invoice.purchaseOrder?.poNumber ?? null,
    invoiceFlags,
    duplicateOf,
    statedTotal,
    computedTotal,
    totalMismatch,
    lineItems,
    totals,
    discrepancyCount: totals.problemLineCount + invoiceFlags.length,
  }
}

function directionFor(variance: number): "overcharge" | "undercharge" | "at_price" {
  if (variance > 0) return "overcharge"
  if (variance < 0) return "undercharge"
  return "at_price"
}

export async function persistInvoiceValidation(
  invoiceId: string,
  facilityId: string,
): Promise<InvoiceValidationResult> {
  const result = await computeInvoiceValidation(invoiceId, facilityId)
  const lineIds = result.lineItems.map((li) => li.lineItemId)
  const varianceLines = result.lineItems.filter(
    (li) =>
      li.contractId !== null &&
      li.contractPrice !== null &&
      li.variancePercent !== null &&
      li.variancePercent !== 0 &&
      li.severity !== null,
  )

  await prisma.$transaction(
    async (tx) => {
      for (const li of result.lineItems) {
        await tx.invoiceLineItem.update({
          where: { id: li.lineItemId, invoice: { id: invoiceId, facilityId } },
          data: {
            contractPrice: li.contractPrice,
            variancePercent: li.variancePercent,
            pricingContractId: li.contractId,
            varianceAmount: li.varianceAmount,
            poExcessQuantity: li.poExcessQuantity,
            poExcessAmount: li.poExcessAmount,
            validationFlags: li.flags,
          },
        })
      }
      for (const li of varianceLines) {
        const data = {
          contractId: li.contractId!,
          contractPrice: li.contractPrice!,
          actualPrice: li.invoicePrice,
          variancePercent: li.variancePercent!,
          severity: li.severity!,
          direction: directionFor(li.variancePercent!),
          dollarImpact: li.varianceAmount ?? 0,
        }
        await tx.invoicePriceVariance.upsert({
          where: { invoiceLineItemId: li.lineItemId },
          create: { invoiceLineItemId: li.lineItemId, ...data },
          update: data,
        })
      }
      await tx.invoicePriceVariance.deleteMany({
        where: {
          invoiceLineItemId: {
            in: lineIds,
            notIn: varianceLines.map((li) => li.lineItemId),
          },
        },
      })
      await tx.invoice.update({
        where: { id: invoiceId, facilityId },
        data: {
          validationFlags: result.invoiceFlags,
          validatedAt: new Date(),
          duplicateOfId: result.duplicateOf?.invoiceId ?? null,
        },
      })
    },
    { timeout: 30_000 },
  )

  return result
}

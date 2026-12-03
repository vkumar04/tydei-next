import { Prisma } from "@/lib/generated/prisma/client"
import { skuKeySql } from "@/lib/divisions/visible-pricing-items"
import { normalizeInvoiceNumber } from "@/lib/invoices/validation"
import { VOID_STATUS } from "@/lib/invoices/status"

type InvoiceNumberClient = Pick<Prisma.TransactionClient, "$executeRaw" | "$queryRaw" | "invoice">

export function invoiceNumberLockKey(facilityId: string, vendorId: string, invoiceNumber: string): string {
  return `invoice-number:${facilityId}:${vendorId}:${normalizeInvoiceNumber(invoiceNumber)}`
}

export async function lockInvoiceNumber(
  tx: InvoiceNumberClient,
  facilityId: string,
  vendorId: string,
  invoiceNumber: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${invoiceNumberLockKey(facilityId, vendorId, invoiceNumber)}, 0))`
}

export async function findInvoiceNumberCollision(
  tx: InvoiceNumberClient,
  input: {
    facilityId: string
    vendorId: string
    invoiceNumber: string
    scope: Prisma.InvoiceWhereInput
  },
): Promise<{ id: string; invoiceNumber: string; invoiceDate: Date } | null> {
  const key = normalizeInvoiceNumber(input.invoiceNumber)
  if (!key) return null
  const numberKey = skuKeySql(Prisma.sql`i."invoiceNumber"`)
  const matches = await tx.$queryRaw<{ id: string }[]>`
    SELECT i.id
    FROM invoice i
    WHERE i."facilityId" = ${input.facilityId}
      AND i."vendorId" = ${input.vendorId}
      AND i.status <> ${VOID_STATUS}
      AND ${numberKey} = ${key}
  `
  if (matches.length === 0) return null
  return tx.invoice.findFirst({
    where: { AND: [{ id: { in: matches.map((m) => m.id) } }, input.scope] },
    select: { id: true, invoiceNumber: true, invoiceDate: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
}

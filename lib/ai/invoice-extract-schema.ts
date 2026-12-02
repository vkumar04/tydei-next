import { z } from "zod"

export const extractedInvoiceLineItemSchema = z.object({
  vendorItemNo: z.string().nullish(),
  description: z.string().nullish(),
  quantity: z.number().nullish(),
  unitPrice: z.number().nullish(),
})

export const extractedInvoiceSchema = z.object({
  invoiceNumber: z.string().nullish(),
  vendorName: z.string().nullish(),
  invoiceDate: z.string().nullish(),
  poNumber: z.string().nullish(),
  lineItems: z.array(extractedInvoiceLineItemSchema).default([]),
  tax: z.number().nullish(),
  shipping: z.number().nullish(),
  discount: z.number().nullish(),
})

export type ExtractedInvoiceLineItem = z.infer<
  typeof extractedInvoiceLineItemSchema
>
export type ExtractedInvoiceData = z.infer<typeof extractedInvoiceSchema>

export function mergeExtractedInvoiceChunks(
  chunks: ExtractedInvoiceData[]
): ExtractedInvoiceData {
  const merged: ExtractedInvoiceData = {
    invoiceNumber: null,
    vendorName: null,
    invoiceDate: null,
    poNumber: null,
    lineItems: [],
    tax: null,
    shipping: null,
    discount: null,
  }
  for (const chunk of chunks) {
    merged.invoiceNumber ??= chunk.invoiceNumber ?? null
    merged.vendorName ??= chunk.vendorName ?? null
    merged.invoiceDate ??= chunk.invoiceDate ?? null
    merged.poNumber ??= chunk.poNumber ?? null
    merged.tax ??= chunk.tax ?? null
    merged.shipping ??= chunk.shipping ?? null
    merged.discount ??= chunk.discount ?? null
    merged.lineItems.push(...(chunk.lineItems ?? []))
  }
  return merged
}

import { z } from "zod"
import { createPaginationSchema } from "./pagination"

export const invoiceLineItemSchema = z.object({
  inventoryDescription: z.string().min(1),
  vendorItemNo: z.string().optional(),
  invoicePrice: z.number().min(0),
  invoiceQuantity: z
    .number()
    .int()
    .refine((q) => q !== 0, "Quantity cannot be zero"),
  uom: z.string().trim().max(12).optional(),
})

export type InvoiceLineItemInput = z.infer<typeof invoiceLineItemSchema>

export const importInvoiceSchema = z.object({
  facilityId: z.string().min(1),
  vendorId: z.string().min(1, "Vendor is required"),
  invoiceNumber: z.string().min(1, "Invoice number is required"),
  invoiceDate: z.string().min(1, "Invoice date is required"),
  purchaseOrderId: z.string().optional(),
  poNumber: z.string().optional(),
  unlinkMissingPo: z.boolean().optional(),
  taxAmount: z.number().min(0).optional(),
  shippingAmount: z.number().min(0).optional(),
  discountAmount: z.number().min(0).optional(),
  notes: z.string().max(2000).optional(),
  statedTotal: z.number().optional(),
  lineItems: z.array(invoiceLineItemSchema).min(1, "At least one line item is required"),
})

export type ImportInvoiceInput = z.infer<typeof importInvoiceSchema>

export const invoiceFiltersSchema = z.object({
  facilityId: z.string().optional(),
  vendorId: z.string().optional(),
  status: z.string().optional(),
  ...createPaginationSchema(200),
})

export type InvoiceFilters = z.infer<typeof invoiceFiltersSchema>

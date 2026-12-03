import { z } from "zod"
import { invoiceLineItemSchema } from "./invoices"

export const submitVendorInvoiceSchema = z.object({
  invoiceNumber: z.string().trim().min(1, "Invoice number is required"),
  facilityId: z.string().min(1, "Facility is required"),
  totalAmount: z.number().positive("Total amount must be positive"),
  invoiceDate: z.string().optional(),
  poNumber: z.string().trim().max(100).optional(),
  notes: z.string().max(2000).optional(),
  lineItems: z.array(invoiceLineItemSchema).max(2000).optional(),
})

export type SubmitVendorInvoiceInput = z.infer<typeof submitVendorInvoiceSchema>

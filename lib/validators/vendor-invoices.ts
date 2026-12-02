import { z } from "zod"

export const submitVendorInvoiceSchema = z.object({
  invoiceNumber: z.string().min(1, "Invoice number is required"),
  facilityId: z.string().min(1, "Facility is required"),
  totalAmount: z.number().positive("Total amount must be positive"),
  invoiceDate: z.string().optional(),
  notes: z.string().max(2000).optional(),
})

export type SubmitVendorInvoiceInput = z.infer<typeof submitVendorInvoiceSchema>

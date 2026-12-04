import { z } from "zod"
import { createPaginationSchema } from "./pagination"
import { POStatusSchema } from "@/lib/validators"

export const poLineItemSchema = z.object({
  sku: z.string().optional(),
  inventoryDescription: z.string().min(1, "Description is required"),
  vendorItemNo: z.string().optional(),
  manufacturerNo: z.string().optional(),
  quantity: z.number().int().min(1, "Quantity must be at least 1"),
  unitPrice: z.number().min(0, "Price must be non-negative"),
  uom: z.string().default("EA"),
  isOffContract: z.boolean().default(false),
  contractId: z.string().optional(),
  lotNumber: z.string().trim().max(100).optional(),
  serialNumber: z.string().trim().max(100).optional(),
})

export type POLineItemInput = z.infer<typeof poLineItemSchema>

export const createPOSchema = z.object({
  facilityId: z.string().min(1),
  vendorId: z.string().min(1, "Vendor is required"),
  orderDate: z
    .string()
    .min(1, "Order date is required")
    .refine((s) => !Number.isNaN(new Date(s).getTime()), "Invalid order date"),
  procedureDate: z
    .string()
    .refine(
      (s) => !Number.isNaN(new Date(s).getTime()),
      "Invalid procedure date",
    )
    .optional(),
  patientMrn: z.string().trim().max(64).optional(),
  patientInitials: z.string().trim().max(10).optional(),
  billToAddress: z.string().trim().max(500).optional(),
  paymentTerms: z.string().trim().max(50).optional(),
  departmentCode: z.string().trim().max(50).optional(),
  glCode: z.string().trim().max(50).optional(),
  specialInstructions: z.string().trim().max(2000).optional(),
  notes: z.string().trim().max(2000).optional(),
  lineItems: z.array(poLineItemSchema).min(1, "At least one line item is required"),
  submit: z.boolean().default(false),
})

export type CreatePOInput = z.input<typeof createPOSchema>

export const updateDraftPOSchema = createPOSchema.omit({
  facilityId: true,
  vendorId: true,
})

export type UpdateDraftPOInput = z.input<typeof updateDraftPOSchema>

export const PO_TYPES = [
  "standard",
  "blanket",
  "planned",
  "contract",
  "emergency",
] as const

export type POTypeValue = (typeof PO_TYPES)[number]

export const PO_TYPE_LABELS: Record<POTypeValue, string> = {
  standard: "Standard",
  blanket: "Blanket",
  planned: "Planned",
  contract: "Contract",
  emergency: "Emergency",
}

export function poTypeLabel(poType: string | null | undefined): string {
  return PO_TYPE_LABELS[(poType ?? "standard") as POTypeValue] ?? "Standard"
}

export const vendorPOLineItemSchema = z.object({
  sku: z.string().optional(),
  inventoryDescription: z.string().min(1, "Description is required"),
  vendorItemNo: z.string().optional(),
  quantity: z.number().int().min(1, "Quantity must be at least 1"),
  unitPrice: z.number().min(0, "Price must be non-negative"),
  uom: z.string().default("EA"),
  isOffContract: z.boolean().default(false),
  contractId: z.string().optional(),
  lotNumber: z.string().trim().max(100).optional(),
})

export const createVendorPOSchema = z.object({
  facilityId: z.string().min(1, "Facility is required"),
  contractId: z.string().optional(),
  poType: z.enum(PO_TYPES).default("standard"),
  orderDate: z
    .string()
    .min(1, "Order date is required")
    .refine((s) => !Number.isNaN(new Date(s).getTime()), "Invalid order date"),
  lineItems: z
    .array(vendorPOLineItemSchema)
    .min(1, "At least one line item is required"),
})

export type CreateVendorPOInput = z.input<typeof createVendorPOSchema>

export const vendorPOFulfillmentSchema = z
  .object({
    id: z.string().min(1),
    markAllFulfilled: z.boolean().optional(),
    lines: z
      .array(
        z.object({
          lineId: z.string().min(1),
          quantityFulfilled: z.number().int().min(0),
        }),
      )
      .max(500)
      .optional(),
  })
  .refine(
    (v) => v.markAllFulfilled === true || (v.lines?.length ?? 0) > 0,
    "Give shipped quantities or mark the order fulfilled",
  )

export type VendorPOFulfillmentInput = z.input<typeof vendorPOFulfillmentSchema>

export const poFiltersSchema = z.object({
  facilityId: z.string().min(1),
  vendorId: z.string().optional(),
  status: POStatusSchema.optional(),
  contractScope: z.enum(["on", "off"]).optional(),
  ...createPaginationSchema(100),
})

export type POFilters = z.infer<typeof poFiltersSchema>

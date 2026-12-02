import type { VendorPORow, VendorFacilityRow, VendorProductRow } from "@/lib/actions/vendor-purchase-orders"

export type POType = "standard" | "blanket" | "planned" | "contract" | "emergency"

export const poTypeLabels: Record<POType, string> = {
  standard: "Standard",
  blanket: "Blanket",
  planned: "Planned",
  contract: "Contract",
  emergency: "Emergency",
}

export const poTypeDescriptions: Record<POType, string> = {
  standard: "One-time purchase order for immediate needs",
  blanket: "Ongoing order with set terms over a period",
  planned: "Scheduled future order with confirmed delivery",
  contract: "Order tied to an existing contract agreement",
  emergency: "Urgent order requiring expedited processing",
}

export const poStatusConfig: Record<string, { label: string; color: string; description: string }> = {
  draft: { label: "Draft", color: "bg-gray-100 text-gray-800", description: "Draft order" },
  pending: { label: "Pending", color: "bg-orange-100 text-orange-800", description: "Awaiting facility review" },
  approved: { label: "Approved", color: "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300", description: "Facility approved - ready to process" },
  sent: { label: "Sent", color: "bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300", description: "Order sent to facility" },
  completed: { label: "Completed", color: "bg-green-200 text-green-900", description: "Order completed" },
  cancelled: { label: "Cancelled", color: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300", description: "Order cancelled" },
}

export interface POLineItem {
  productId: string
  productName: string
  description?: string
  sku: string
  vendorItemNo?: string
  lotSn?: string
  quantity: number
  unitPrice: number
  uom: string
  isException?: boolean
  exceptionReason?: string
}

export type { VendorPORow, VendorFacilityRow, VendorProductRow }

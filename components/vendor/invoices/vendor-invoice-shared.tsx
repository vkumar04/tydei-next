"use client"

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  DollarSign,
  FileText,
  FileUp,
} from "lucide-react"

import type { InvoiceFlag } from "@/lib/invoices/validation"
import { vendorInvoiceBucket } from "@/lib/invoices/status"

export type InvoiceRow = {
  id: string
  invoiceNumber: string
  facility: { name: string } | null
  purchaseOrder: { id: string; poNumber: string } | null
  invoiceDate: Date | string
  totalInvoiceCost: number | string | null
  status: string
  disputeStatus?: "none" | "disputed" | "resolved" | "rejected"
  disputeNote: string | null
  lineItemCount: number
  flaggedCount: number | null
  variance: number | null
  variancePercent: number | null
  validated: boolean
  pricingVisible: boolean
  hasFindings: boolean
  flags: InvoiceFlag[]
}

export function vendorStatusTab(inv: { status: string }): string {
  const bucket = vendorInvoiceBucket(inv.status)
  return bucket === "sent" ? "submitted" : bucket
}

export function isDisputedInvoice(inv: {
  status: string
  disputeStatus?: string | null
}): boolean {
  return inv.status === "disputed" || inv.disputeStatus === "disputed"
}

export interface StatusConfigEntry {
  label: string
  color: string
  icon: React.ElementType
}

export const UNKNOWN_STATUS_COLOR = "bg-muted text-muted-foreground"

export function statusEntry(status: string): StatusConfigEntry {
  return (
    statusConfig[status] ?? { label: status, color: UNKNOWN_STATUS_COLOR, icon: FileText }
  )
}

export const statusConfig: Record<string, StatusConfigEntry> = {
  draft: {
    label: "Draft",
    color: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300",
    icon: Clock,
  },
  submitted: {
    label: "Submitted",
    color:
      "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300",
    icon: FileUp,
  },
  pending: {
    label: "In review",
    color:
      "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300",
    icon: FileText,
  },
  verified: {
    label: "Approved",
    color:
      "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300",
    icon: CheckCircle2,
  },
  validated: {
    label: "Approved",
    color:
      "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300",
    icon: CheckCircle2,
  },
  disputed: {
    label: "Disputed",
    color: "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300",
    icon: AlertTriangle,
  },
  approved: {
    label: "Approved",
    color:
      "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300",
    icon: CheckCircle2,
  },
  void: {
    label: "Void",
    color: UNKNOWN_STATUS_COLOR,
    icon: FileText,
  },
  paid: {
    label: "Paid",
    color:
      "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300",
    icon: DollarSign,
  },
}

export const statusTabs: {
  value: string
  label: string
  icon: React.ElementType
}[] = [
  { value: "all", label: "All", icon: FileText },
  { value: "draft", label: "Draft", icon: Clock },
  { value: "submitted", label: "Sent", icon: FileUp },
  { value: "approved", label: "Approved", icon: CheckCircle2 },
  { value: "paid", label: "Paid", icon: DollarSign },
  { value: "disputed", label: "Disputed", icon: AlertTriangle },
]

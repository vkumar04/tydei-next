import type { LucideIcon } from "lucide-react"

export type ReportTypeId =
  | "performance"
  | "rebates"
  | "roster"
  | "leakage"

export interface ReportType {
  id: ReportTypeId
  name: string
  description: string
  icon: LucideIcon
  frequency: string
}

export interface RecentReport {
  id: string
  name: string
  type: ReportTypeId | string
  date: string
  status: string
  size: string
}

export interface ReportsDateRange {
  from: string
  to: string
}

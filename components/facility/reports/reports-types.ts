export interface ReportsDateRange {
  from: string
  to: string
}

export type ReportTabKey =
  | "overview"
  | "usage"
  | "capital"
  | "service"
  | "tie_in"
  | "grouped"
  | "pricing"
  | "calculations"
  | "by_rebate_type"

export interface ReportsContract {
  id: string
  name: string
  contractType: string
  status: string
  vendorId: string
  vendorName: string
}

export type {
  ReportsDateRange,
  ReportTabKey,
} from "@/components/facility/reports/reports-types"

export interface VendorReportsContract {
  id: string
  name: string
  contractType: string
  status: string
  vendorId: string
  vendorName: string
  facilityId: string | null
  facilityName: string
  isPrimary: boolean
}

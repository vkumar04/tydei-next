import type { ReportFrequency, ReportType } from "@/lib/generated/prisma/enums"

export const SCHEDULE_REPORT_LABEL: Record<ReportType, string> = {
  contract_performance: "Contract performance",
  rebate_summary: "Rebate summary",
  spend_analysis: "Price discrepancy",
  market_share: "Market share",
  case_costing: "Case costing",
}

export const SCHEDULE_FREQUENCY_LABEL: Record<ReportFrequency, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
}

export function scheduleDisplayName(row: {
  reportType: ReportType
  frequency: ReportFrequency
  dayOfMonth: number | null
}): string {
  const frequency =
    row.frequency === "monthly" && row.dayOfMonth
      ? `Monthly on day ${row.dayOfMonth}`
      : SCHEDULE_FREQUENCY_LABEL[row.frequency]
  return `${SCHEDULE_REPORT_LABEL[row.reportType]} · ${frequency}`
}

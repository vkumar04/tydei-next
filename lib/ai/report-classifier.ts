export type ReportType =
  | "contract_performance"
  | "surgeon_performance"
  | "rebate_analysis"
  | "invoice_discrepancy"
  | "custom"

export const REPORT_COLUMN_TEMPLATES: Record<ReportType, string[]> = {
  contract_performance: [
    "Vendor",
    "Contract ID",
    "Start Date",
    "End Date",
    "Total Spend",
    "Rebate Earned",
    "Compliance %",
  ],
  surgeon_performance: [
    "Surgeon",
    "Specialty",
    "Total Cases",
    "Avg Case Cost",
    "Contract Compliance",
    "Rebate Contribution",
    "Cost Efficiency",
  ],
  rebate_analysis: [
    "Vendor",
    "Contract",
    "Current Tier",
    "Next Tier",
    "Current Spend",
    "Spend to Next Tier",
    "Potential Additional Rebate",
  ],
  invoice_discrepancy: [
    "Invoice #",
    "Vendor",
    "Invoice Date",
    "Invoiced Amount",
    "Contract Amount",
    "Variance",
    "Status",
  ],
  custom: ["Category", "Metric", "Value", "Change", "Status"],
}

export function classifyReportPrompt(prompt: string): ReportType {
  const p = (prompt ?? "").toLowerCase()

  if (p.includes("contract") || p.includes("vendor")) {
    return "contract_performance"
  }
  if (p.includes("surgeon") || p.includes("physician")) {
    return "surgeon_performance"
  }
  if (p.includes("rebate") || p.includes("tier")) {
    return "rebate_analysis"
  }
  if (
    p.includes("invoice") ||
    p.includes("discrepancy") ||
    p.includes("variance")
  ) {
    return "invoice_discrepancy"
  }
  return "custom"
}

export function buildCSVFilename(title: string, date?: Date): string {
  const safeTitle = (title ?? "")
    .replace(/[/\\:*?"<>|]/g, "")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")

  const d = date ?? new Date()
  const iso = d.toISOString().slice(0, 10)

  return `${safeTitle}_${iso}.csv`
}

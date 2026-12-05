import { toCSV } from "@/lib/reports/csv-export"

export interface ExportRow {
  name: string
  vendorName: string
  contractType: string
  status: string
  effectiveDate: string
  expirationDate: string
  totalValue: number
  spend: number
  rebateEarned: number
}

function cents(value: number): string {
  if (!Number.isFinite(value)) return ""
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? "0" : rounded.toFixed(2)
}

export function buildContractsCSV(rows: ExportRow[]): string {
  return toCSV<ExportRow & Record<string, unknown>>({
    columns: [
      { key: "name", label: "Contract Name" },
      { key: "vendorName", label: "Vendor" },
      {
        key: "contractType",
        label: "Type",
        format: (v) => String(v).replace(/_/g, " "),
      },
      { key: "status", label: "Status" },
      { key: "effectiveDate", label: "Effective Date" },
      { key: "expirationDate", label: "Expiration Date" },
      { key: "totalValue", label: "Total Value", format: (v) => cents(Number(v)) },
      { key: "spend", label: "Spend", format: (v) => cents(Number(v)) },
      { key: "rebateEarned", label: "Rebate Earned", format: (v) => cents(Number(v)) },
    ],
    rows: rows.map((r) => ({ ...r })),
  })
}

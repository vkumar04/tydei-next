import {
  V0_BAND_LABEL,
  lineVarianceDollar,
  type PriceDiscrepancy,
} from "@/components/facility/reports/price-discrepancy-table"
import type { CogVarianceBand } from "@/lib/contracts/cog-variance-band"
import {
  SAVINGS_SUPPRESSED_SHORT,
  toSavingsSuppressedReason,
} from "@/lib/cog/savings"
import { toCSV } from "@/lib/reports/csv-export"
import {
  formatExportDollars,
  formatExportPercent,
} from "@/lib/reports/export-formatters"

export function priceDiscrepancyCsv(rows: readonly PriceDiscrepancy[]): string {
  return toCSV({
    columns: [
      { key: "invoiceNumber", label: "Invoice #" },
      { key: "vendorName", label: "Vendor" },
      { key: "itemDescription", label: "Item" },
      { key: "vendorItemNo", label: "Vendor Item #" },
      {
        key: "invoicePrice",
        label: "Invoice Price",
        format: (v) => formatExportDollars(v as number),
      },
      {
        key: "contractPrice",
        label: "Contract Price",
        format: (v) => (v == null ? "" : formatExportDollars(v as number)),
      },
      {
        key: "variancePercent",
        label: "Variance %",
        format: (v) => (v == null ? "" : formatExportPercent(v as number)),
      },
      {
        key: "lineVarianceDollar",
        label: "Variance $ (line)",
        format: (v) => (v == null ? "" : formatExportDollars(v as number)),
      },
      {
        key: "quantity",
        label: "Quantity",
        format: (v) => String(v ?? ""),
      },
      {
        key: "totalLineCost",
        label: "Total Line Cost",
        format: (v) => formatExportDollars(v as number),
      },
      {
        key: "varianceBand",
        label: "Severity",
        format: (v) => (v == null ? "" : V0_BAND_LABEL[v as CogVarianceBand]),
      },
      {
        key: "priceDiscrepancyReason",
        label: "Held for Review",
        format: (v) => {
          const reason = toSavingsSuppressedReason(v as string | null | undefined)
          return reason ? SAVINGS_SUPPRESSED_SHORT[reason] : ""
        },
      },
      {
        key: "uomMismatch",
        label: "Unit of Measure Mismatch",
        format: (v) => (v ? "Yes" : "No"),
      },
    ],
    rows: rows.map((r) => ({ ...r, lineVarianceDollar: lineVarianceDollar(r) })) as unknown as Record<
      string,
      unknown
    >[],
  })
}

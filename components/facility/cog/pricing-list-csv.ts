import type { UnifiedPricingRow } from "@/lib/actions/pricing-files"
import { toCSV } from "@/lib/reports/csv-export"

function money(value: string | null): string {
  if (value === null || value === "") return ""
  const n = Number(value)
  return Number.isFinite(n) ? n.toFixed(2) : ""
}

function percent(value: string | null): string {
  if (value === null || value === "") return ""
  const n = Number(value)
  return Number.isFinite(n) ? (Math.round(n * 10000) / 100).toString() : ""
}

export function buildPricingListCsv(rows: UnifiedPricingRow[]): string {
  return toCSV({
    columns: [
      { key: "vendorItemNo", label: "Vendor Item #" },
      { key: "productDescription", label: "Description" },
      { key: "vendorName", label: "Vendor" },
      { key: "category", label: "Category" },
      { key: "listPrice", label: "List Price" },
      { key: "contractPrice", label: "Contract Price" },
      { key: "carveOutPercent", label: "Carve-Out %" },
      { key: "source", label: "Source" },
      { key: "contractName", label: "Contract" },
    ],
    rows: rows.map((r) => ({
      vendorItemNo: r.vendorItemNo,
      productDescription: r.productDescription,
      vendorName: r.vendor.name,
      category: r.category ?? "",
      listPrice: money(r.listPrice),
      contractPrice: money(r.contractPrice),
      carveOutPercent: percent(r.carveOutPercent),
      source: r.source === "contract" ? "Contract" : "File",
      contractName: r.contractName ?? "",
    })),
  })
}

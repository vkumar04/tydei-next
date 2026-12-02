import type { ContractPricingItem } from "@/lib/actions/pricing-files-types"

export interface SanitizedPricingRow {
  vendorItemNo: string
  description?: string
  category?: string
  unitPrice: number
  listPrice: number | null
  uom: string
  carveOutPercent: number | null
  effectiveDate: Date | null
  expirationDate: Date | null
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v)
}

function toValidDate(v: string | undefined): Date | null {
  if (!v) return null
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

export function normalizeCarveOutPercent(value: number | undefined | null): number | null {
  if (!isFiniteNumber(value)) return null
  const fraction = value > 1 ? value / 100 : value
  if (fraction < 0 || fraction > 9.9999) return null
  return fraction
}

export function sanitizePricingRow(item: ContractPricingItem): SanitizedPricingRow {
  return {
    vendorItemNo: item.vendorItemNo,
    description: item.description,
    category: item.category,
    unitPrice: isFiniteNumber(item.unitPrice) ? item.unitPrice : 0,
    listPrice: isFiniteNumber(item.listPrice) ? item.listPrice : null,
    uom: item.uom ?? "EA",
    carveOutPercent: normalizeCarveOutPercent(item.carveOutPercent),
    effectiveDate: toValidDate(item.effectiveDate),
    expirationDate: toValidDate(item.expirationDate),
  }
}

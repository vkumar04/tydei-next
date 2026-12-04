import { formatCurrency } from "@/lib/formatting"

export const VENDOR_CATEGORY_SHARE_LABEL = "Share in your categories"

export const VENDOR_ALL_SALES_LABEL = "All sales"

export function vendorDashboardSalesSublabel(
  lifetimeSales: number,
  categorySharePct: number,
): string {
  return `${VENDOR_ALL_SALES_LABEL.toLowerCase()}, lifetime ${formatCurrency(lifetimeSales)} · ${categorySharePct.toFixed(1)}% ${VENDOR_CATEGORY_SHARE_LABEL.toLowerCase()} (all time)`
}

export type VendorSalesBasis = "purchases" | "contract_value"

export const NO_PURCHASE_DATA_LABEL = "No purchase data yet"

export interface VendorDashboardSalesStat {
  label: string
  value: number
  sublabel: string
}

export function vendorDashboardSalesStat(input: {
  basis: VendorSalesBasis
  salesTrailing12Mo: number
  lifetime: number
  categorySharePct: number
}): VendorDashboardSalesStat {
  if (input.basis === "contract_value") {
    return {
      label: "Contract Value",
      value: input.lifetime,
      sublabel: `${NO_PURCHASE_DATA_LABEL} · total value of your contracts, not sales`,
    }
  }
  return {
    label: "All Sales (Trailing 12 Mo)",
    value: input.salesTrailing12Mo,
    sublabel: vendorDashboardSalesSublabel(input.lifetime, input.categorySharePct),
  }
}

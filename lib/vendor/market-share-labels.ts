import { formatCurrency } from "@/lib/formatting"

export const VENDOR_CATEGORY_SHARE_LABEL = "Share in your categories"

export const VENDOR_ALL_SALES_LABEL = "All sales"

export function vendorDashboardSalesSublabel(
  lifetimeSales: number,
  categorySharePct: number,
): string {
  return `${VENDOR_ALL_SALES_LABEL.toLowerCase()}, lifetime ${formatCurrency(lifetimeSales)} · ${categorySharePct.toFixed(1)}% ${VENDOR_CATEGORY_SHARE_LABEL.toLowerCase()} (all time)`
}

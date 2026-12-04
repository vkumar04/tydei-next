import type { DashboardKPIs } from "@/lib/dashboard/kpi-calc"

export function offContractSpendYTD(
  kpi: Pick<DashboardKPIs, "totalSpendYTD" | "onContractSpendYTD">,
): number {
  return Math.max(0, (kpi.totalSpendYTD ?? 0) - (kpi.onContractSpendYTD ?? 0))
}

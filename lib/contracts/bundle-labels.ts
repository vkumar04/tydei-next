import { endOfDayUTC } from "@/lib/contracts/recompute/accrual-windows"
import type {
  BundleComplianceMode,
  BundleComplianceStatus,
} from "@/lib/contracts/bundle-evaluate"
import { humanizeEnum } from "@/lib/reports/labels"

export const BUNDLE_MODE_LABELS: Record<BundleComplianceMode, string> = {
  all_or_nothing: "All-or-nothing",
  proportional: "Proportional",
  cross_vendor: "Cross-vendor",
}

export const BUNDLE_STATUS_LABELS: Record<BundleComplianceStatus, string> = {
  compliant: "Compliant",
  partial: "Partially compliant",
  non_compliant: "Not compliant",
}

export const BUNDLE_BONUS_LEVEL_LABELS: Record<
  "none" | "base" | "bonus" | "accelerator",
  string
> = {
  none: "None",
  base: "Base rate",
  bonus: "Bonus rate",
  accelerator: "Accelerator",
}

export function bundleModeLabel(mode: string | null | undefined): string {
  if (mode && Object.prototype.hasOwnProperty.call(BUNDLE_MODE_LABELS, mode)) {
    return BUNDLE_MODE_LABELS[mode as BundleComplianceMode]
  }
  return humanizeEnum(mode)
}

export function bundleMinimumMetPctLabel(metPct: number, met: boolean): string {
  if (!Number.isFinite(metPct)) return "—"
  if (!met && Math.round(metPct) >= 100) {
    return `${(Math.floor(Math.min(metPct, 99.99) * 10) / 10).toFixed(1)}%`
  }
  return `${metPct.toFixed(0)}%`
}

export function showNoBundlesEmptyState(bundleCount: number): boolean {
  return bundleCount === 0
}

export function bundleCountedThroughLabel(
  windowEnd: Date | string | null,
  asOf: Date = new Date(),
): string {
  if (windowEnd && endOfDayUTC(new Date(windowEnd)) < asOf) return ""
  return ", counted through today"
}

import type {
  BundleComplianceMode,
  BundleComplianceStatus,
} from "@/lib/contracts/bundle-evaluate"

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

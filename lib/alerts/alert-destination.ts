import type { AlertType } from "@/lib/alerts/alert-types"

export interface AlertDestinationInput {
  alertType: AlertType
  actionLink: string | null
  contractId: string | null
  vendorId: string | null
  metadata: Record<string, unknown>
}

export interface AlertDestination {
  href: string
  label: string
}

function safeFacilityLink(link: string | null): string | null {
  if (!link) return null
  return /^\/dashboard(?:[/?#]|$)/.test(link) ? link : null
}

function contractLink(contractId: string | null): string | null {
  return contractId ? `/dashboard/contracts/${encodeURIComponent(contractId)}` : null
}

function cogLink(params: Record<string, string>): string {
  return `/dashboard/cog-data?${new URLSearchParams(params).toString()}`
}

function metaString(metadata: Record<string, unknown>, key: string): string | null {
  const v = metadata[key]
  return typeof v === "string" && v.length > 0 ? v : null
}

function pick(href: string | null, label: string): AlertDestination | null {
  return href ? { href, label } : null
}

export function alertDestination(input: AlertDestinationInput): AlertDestination | null {
  const fallback = safeFacilityLink(input.actionLink)
  const contract = contractLink(input.contractId) ?? fallback
  switch (input.alertType) {
    case "off_contract": {
      const vendorId = input.vendorId ?? metaString(input.metadata, "vendor_id")
      return vendorId
        ? {
            href: cogLink({ vendorId, matchStatus: "off_contract_item" }),
            label: "View Off-Contract Purchases",
          }
        : pick(fallback, "View Off-Contract Purchases")
    }
    case "compliance_drop":
      return {
        href: cogLink({ matchStatus: "off_contract_item" }),
        label: "Review Off-Contract Purchases",
      }
    case "vendor_inactive": {
      const vendorId = input.vendorId ?? metaString(input.metadata, "vendor_id")
      return contract
        ? { href: contract, label: "View Contract" }
        : vendorId
          ? { href: cogLink({ vendorId }), label: "View Vendor Purchases" }
          : null
    }
    case "tie_in_at_risk": {
      const bundleId = metaString(input.metadata, "bundle_id")
      return bundleId
        ? {
            href: `/dashboard/contracts/bundles/${encodeURIComponent(bundleId)}`,
            label: "View Tie-In Bundle",
          }
        : pick(fallback ?? contract, "View Tie-In Bundle")
    }
    case "rebate_due":
      return pick(contract, "View Rebate Ledger")
    case "pricing_error":
      return pick(fallback ?? contract, "View Invoice")
    case "expiring_contract":
    case "tier_threshold":
    case "payment_due":
    case "compliance":
      return pick(contract, "View Contract")
    case "submission_decision":
      return { href: "/dashboard/contracts", label: "View Contract Submissions" }
  }
}

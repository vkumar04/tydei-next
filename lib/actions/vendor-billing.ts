"use server"

import { requireVendor } from "@/lib/actions/auth"
import { requireCan } from "@/lib/actions/auth-permissions"
import { getStripe } from "@/lib/stripe"
import { serialize } from "@/lib/serialize"
import { loadOrgBillingSnapshot, type OrgBillingSnapshot } from "@/lib/billing/org-billing"

export async function getVendorBilling(): Promise<OrgBillingSnapshot> {
  const { vendor } = await requireVendor()
  await requireCan("settings.view")
  if (!process.env.STRIPE_SECRET_KEY) return { status: "not_configured" }
  if (!vendor.organizationId) return { status: "no_organization" }
  try {
    return serialize(await loadOrgBillingSnapshot(getStripe(), vendor.organizationId))
  } catch (err) {
    console.error("[getVendorBilling]", err, { vendorId: vendor.id })
    return { status: "unavailable" }
  }
}

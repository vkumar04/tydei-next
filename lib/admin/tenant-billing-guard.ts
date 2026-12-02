import { getStripe } from "@/lib/stripe"
import { countOrgOpenSubscriptions } from "@/lib/billing/stripe-customer"
import { billingBlockedMessage, billingUnverifiedMessage } from "@/lib/admin/tenant-delete"

export async function tenantBillingBlocker(
  noun: "facility" | "vendor",
  name: string,
  organizationId: string | null,
): Promise<string | null> {
  if (!organizationId) return null
  if (!process.env.STRIPE_SECRET_KEY) return null
  try {
    const open = await countOrgOpenSubscriptions(getStripe(), organizationId)
    return open > 0 ? billingBlockedMessage(noun, name, open) : null
  } catch (err) {
    console.error("[tenantBillingBlocker]", err, { organizationId, noun })
    return billingUnverifiedMessage(noun, name)
  }
}

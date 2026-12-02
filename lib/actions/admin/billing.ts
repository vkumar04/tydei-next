"use server"

import { z } from "zod"
import type Stripe from "stripe"
import { requireAdmin } from "@/lib/actions/auth"
import { getStripe } from "@/lib/stripe"
import { prisma } from "@/lib/db"
import { CreditTierId } from "@/lib/generated/prisma/enums"
import type { AICredit } from "@/lib/generated/prisma/client"
import { serialize } from "@/lib/serialize"
import { appUrl } from "@/lib/site-url"
import { logAudit } from "@/lib/audit"
import { toSafeResult, type SafeResult } from "@/lib/actions/safe-result"
import { toStripeInvoiceRow, type StripeInvoiceRow } from "@/lib/billing/stripe-rows"
import {
  invoiceBucket,
  summarizeInvoices,
  type InvoiceSummary,
} from "@/lib/billing/invoice-summary"
import {
  loadRecurringRevenue,
  type RecurringRevenueSummary,
} from "@/lib/billing/recurring-revenue"
import { findOrCreateOrgStripeCustomer } from "@/lib/billing/stripe-customer"

export type { StripeInvoiceRow } from "@/lib/billing/stripe-rows"
export type { RecurringRevenueSummary } from "@/lib/billing/recurring-revenue"
export type { InvoiceSummary } from "@/lib/billing/invoice-summary"

const INVOICE_CAP = 10_000

export async function getStripeInvoices(input: {
  status?: "paid" | "pending" | "overdue"
}): Promise<{
  invoices: StripeInvoiceRow[]
  total: number
  summary: InvoiceSummary
  truncated: boolean
  cap: number
}> {
  await requireAdmin()
  const { status } = input
  const now = new Date()

  const stripe = getStripe()
  const all: StripeInvoiceRow[] = []
  let truncated = false
  for await (const invoice of stripe.invoices.list({ limit: 100 })) {
    if (all.length >= INVOICE_CAP) {
      truncated = true
      break
    }
    all.push(toStripeInvoiceRow(invoice))
  }
  const invoices = status ? all.filter((row) => invoiceBucket(row, now) === status) : all

  return serialize({
    invoices,
    total: invoices.length,
    summary: summarizeInvoices(all, now),
    truncated,
    cap: INVOICE_CAP,
  })
}

export async function getRecurringRevenue(): Promise<RecurringRevenueSummary> {
  await requireAdmin()
  return serialize(await loadRecurringRevenue(getStripe()))
}

const CREDIT_TIER_LIMITS: Record<CreditTierId, number> = {
  starter: 500,
  professional: 2000,
  enterprise: 5000,
  unlimited: 999999,
}

const updateAICreditTierSchema = z.object({
  entityId: z.string().min(1),
  entityType: z.enum(["facility", "vendor"]),
  tierId: z.enum(CreditTierId),
})

function startOfMonthUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1))
}

function endOfMonthUtc(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0, 23, 59, 59, 999))
}

type UpdateAICreditTierInput = z.input<typeof updateAICreditTierSchema>
type UpdatedAICreditTier = Pick<AICredit, "tierId" | "monthlyCredits"> & Record<"creditId", string>

export async function updateAICreditTier(
  input: UpdateAICreditTierInput,
): Promise<SafeResult<UpdatedAICreditTier>> {
  return toSafeResult("updateAICreditTier", { entityId: input?.entityId }, async () => {
    const session = await requireAdmin()
    const { entityId, entityType, tierId } = updateAICreditTierSchema.parse(input)
    const monthlyCredits = CREDIT_TIER_LIMITS[tierId]

    const result = await prisma.$transaction(async (tx) => {
      const exists =
        entityType === "facility"
          ? await tx.facility.findUnique({ where: { id: entityId }, select: { id: true } })
          : await tx.vendor.findUnique({ where: { id: entityId }, select: { id: true } })
      if (!exists) throw new Error(`The ${entityType} to update was not found`)

      const where = entityType === "facility" ? { facilityId: entityId } : { vendorId: entityId }
      const current = await tx.aICredit.findFirst({
        where,
        orderBy: { billingPeriodEnd: "desc" },
        select: { id: true, tierId: true, monthlyCredits: true },
      })

      if (current) {
        await tx.aICredit.update({
          where: { id: current.id },
          data: { tierId, monthlyCredits },
        })
        return { creditId: current.id, previous: current, created: false }
      }

      const now = new Date()
      const created = await tx.aICredit.create({
        data: {
          ...where,
          tierId,
          monthlyCredits,
          billingPeriodStart: startOfMonthUtc(now),
          billingPeriodEnd: endOfMonthUtc(now),
        },
        select: { id: true },
      })
      return { creditId: created.id, previous: null, created: true }
    })

    await logAudit({
      userId: session.user.id,
      action: "ai_credit.tier_updated",
      entityType,
      entityId,
      metadata: {
        creditId: result.creditId,
        created: result.created,
        from: result.previous
          ? { tierId: result.previous.tierId, monthlyCredits: result.previous.monthlyCredits }
          : null,
        to: { tierId, monthlyCredits },
      },
    })

    return { creditId: result.creditId, tierId, monthlyCredits }
  })
}

async function organizationForBilling(organizationId: string) {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      id: true,
      name: true,
      facility: { select: { id: true, name: true } },
      vendor: { select: { id: true, name: true } },
    },
  })
  if (!org) throw new Error("Organization not found")
  if (!org.facility && !org.vendor) {
    throw new Error("Organization is not linked to a facility or vendor")
  }
  return org
}

type BillingOrganization = Awaited<ReturnType<typeof organizationForBilling>>

function billingMetadata(org: BillingOrganization): Record<string, string> {
  const metadata: Record<string, string> = { organizationId: org.id }
  if (org.facility) metadata.facilityId = org.facility.id
  if (org.vendor) metadata.vendorId = org.vendor.id
  return metadata
}

const checkoutSchema = z.object({
  priceId: z.string().regex(/^price_[A-Za-z0-9_]+$/, "Invalid Stripe price id"),
  organizationId: z.string().min(1),
})

type CheckoutInput = z.input<typeof checkoutSchema>
type RedirectUrl = Record<"url", string>

export async function createCheckoutSession(
  input: CheckoutInput,
): Promise<SafeResult<RedirectUrl>> {
  return toSafeResult(
    "createCheckoutSession",
    { organizationId: input?.organizationId },
    async () => {
      const session = await requireAdmin()
      const { priceId, organizationId } = checkoutSchema.parse(input)
      const org = await organizationForBilling(organizationId)
      const metadata = billingMetadata(org)

      const stripe = getStripe()
      const { customerId, created } = await findOrCreateOrgStripeCustomer(stripe, {
        organizationId: org.id,
        name: org.facility?.name ?? org.vendor?.name ?? org.name,
        metadata,
      })

      const checkout = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customerId,
        line_items: [{ price: priceId, quantity: 1 }],
        success_url: `${appUrl}/admin/billing?success=true`,
        cancel_url: `${appUrl}/admin/billing?cancelled=true`,
        metadata,
        subscription_data: { metadata },
      })
      if (!checkout.url) {
        throw new Error("Stripe did not return a checkout URL. Try again.")
      }

      await logAudit({
        userId: session.user.id,
        action: "billing.checkout_session_created",
        entityType: "organization",
        entityId: org.id,
        metadata: {
          priceId,
          customerId,
          customerCreated: created,
          checkoutSessionId: checkout.id,
        },
      })

      return { url: checkout.url }
    },
  )
}

const subscriptionIdSchema = z
  .string()
  .regex(/^sub_[A-Za-z0-9_]+$/, "Invalid Stripe subscription id")

function customerIdOf(customer: string | Stripe.Customer | Stripe.DeletedCustomer): string {
  return typeof customer === "string" ? customer : customer.id
}

type CancelledSubscription = Record<"id" | "status", string>

export async function cancelSubscription(
  subscriptionId: string,
): Promise<SafeResult<CancelledSubscription>> {
  return toSafeResult("cancelSubscription", { subscriptionId }, async () => {
    const session = await requireAdmin()
    const id = subscriptionIdSchema.parse(subscriptionId)

    const cancelled = await getStripe().subscriptions.cancel(id)

    await logAudit({
      userId: session.user.id,
      action: "billing.subscription_cancelled",
      entityType: "subscription",
      entityId: id,
      metadata: {
        status: cancelled.status,
        organizationId: cancelled.metadata?.organizationId ?? null,
        customerId: customerIdOf(cancelled.customer),
      },
    })

    return { id: cancelled.id, status: cancelled.status }
  })
}

type BillingPortalInput = Record<"facilityId", string>

export async function createBillingPortalSession(
  input: BillingPortalInput,
): Promise<SafeResult<RedirectUrl>> {
  return toSafeResult(
    "createBillingPortalSession",
    { facilityId: input?.facilityId },
    async () => {
      const session = await requireAdmin()
      const facilityId = z.string().min(1).parse(input?.facilityId)

      const facility = await prisma.facility.findUnique({
        where: { id: facilityId },
        select: { id: true, organizationId: true },
      })
      if (!facility) throw new Error("Facility not found")
      if (!facility.organizationId) {
        throw new Error("Facility is not linked to an organization")
      }

      const org = await organizationForBilling(facility.organizationId)
      const stripe = getStripe()
      const { customerId, created } = await findOrCreateOrgStripeCustomer(stripe, {
        organizationId: org.id,
        name: org.facility?.name ?? org.name,
        metadata: billingMetadata(org),
      })

      const portal = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${appUrl}/admin/billing`,
      })
      if (!portal.url) {
        throw new Error("Stripe did not return a billing portal URL. Try again.")
      }

      await logAudit({
        userId: session.user.id,
        action: "billing.portal_session_created",
        entityType: "facility",
        entityId: facility.id,
        metadata: { organizationId: org.id, customerId, customerCreated: created },
      })

      return { url: portal.url }
    },
  )
}

export interface PlanInfo {
  id: string
  name: string
  price: number
  interval: string
  features: string[]
}

export async function getAvailablePlans(): Promise<PlanInfo[]> {
  await requireAdmin()

  try {
    const prices = await getStripe().prices.list({
      active: true,
      type: "recurring",
      expand: ["data.product"],
      limit: 10,
    })

    return prices.data.map((price) => {
      const product = price.product as Stripe.Product
      return {
        id: price.id,
        name: product.name ?? price.nickname ?? "Plan",
        price: (price.unit_amount ?? 0) / 100,
        interval: price.recurring?.interval ?? "month",
        features: product.marketing_features?.map((f) => f.name ?? "") ?? [],
      }
    })
  } catch {
    return [
      {
        id: "price_starter",
        name: "Starter",
        price: 299,
        interval: "month",
        features: [
          "Up to 5 contracts",
          "Basic reporting",
          "Email support",
          "500 AI credits/month",
        ],
      },
      {
        id: "price_professional",
        name: "Professional",
        price: 499,
        interval: "month",
        features: [
          "Unlimited contracts",
          "Advanced reporting & PDF export",
          "Priority support",
          "2,000 AI credits/month",
          "Surgeon scorecards",
        ],
      },
      {
        id: "price_enterprise",
        name: "Enterprise",
        price: 999,
        interval: "month",
        features: [
          "Everything in Professional",
          "Multi-facility support",
          "Custom integrations",
          "Dedicated success manager",
          "5,000 AI credits/month",
        ],
      },
    ]
  }
}

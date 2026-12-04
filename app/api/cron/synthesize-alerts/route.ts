import { timingSafeEqual } from "node:crypto"
import { connection } from "next/server"
import { revalidateTag } from "next/cache"
import { facilityAnalyticsTag } from "@/lib/actions/analytics/_cached"
import { prisma } from "@/lib/db"
import { runAlertSynthesisForFacility } from "@/lib/alerts/synthesize-persist"
import { runAlertSynthesisForVendor } from "@/lib/alerts/vendor-synthesize-persist"
import { expireContracts, type ExpireContractsResult } from "@/lib/contracts/expire-contracts"
import {
  runScheduledEmails,
  scheduledEmailsEnabled,
  type ScheduledEmailCounts,
} from "@/lib/emails/scheduled/run"

function authorized(request: Request, secret: string): boolean {
  const provided = Buffer.from(request.headers.get("authorization") ?? "")
  const expected = Buffer.from(`Bearer ${secret}`)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export async function GET(request: Request) {
  await connection()
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return new Response("Not found", { status: 404 })
  }
  if (!authorized(request, secret)) {
    return new Response("Unauthorized", { status: 401 })
  }
  const startedAt = Date.now()

  let lifecycle: ExpireContractsResult | null = null
  try {
    lifecycle = await expireContracts()
    console.info("[expire-contracts]", lifecycle)
  } catch (err) {
    console.error("[expire-contracts]", err)
  }

  const facilities = await prisma.facility.findMany({
    select: { id: true, name: true },
  })

  let created = 0
  let updated = 0
  let resolved = 0
  const failures: Array<{ facilityId: string; reason: string }> = []

  for (const f of facilities) {
    try {
      const result = await runAlertSynthesisForFacility(f.id)
      revalidateTag(facilityAnalyticsTag(f.id), { expire: 0 })
      created += result.created
      updated += result.updated
      resolved += result.resolved
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.error("[cron/synthesize-alerts] facility failed", err, {
        facilityId: f.id,
        facilityName: f.name,
      })
      failures.push({ facilityId: f.id, reason })
    }
  }

  const vendors = await prisma.vendor.findMany({
    where: { status: "active" },
    select: { id: true, name: true },
  })
  const vendorFailures: Array<{ vendorId: string; reason: string }> = []
  const vendorTotals = { created: 0, updated: 0, resolved: 0 }
  for (const v of vendors) {
    try {
      const result = await runAlertSynthesisForVendor(v.id, undefined)
      vendorTotals.created += result.created
      vendorTotals.updated += result.updated
      vendorTotals.resolved += result.resolved
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      console.error("[cron/synthesize-alerts] vendor failed", err, {
        vendorId: v.id,
        vendorName: v.name,
      })
      vendorFailures.push({ vendorId: v.id, reason })
    }
  }

  let emails: ScheduledEmailCounts | null = null
  if (scheduledEmailsEnabled()) {
    try {
      emails = await runScheduledEmails({ now: new Date(), startedAt })
    } catch (err) {
      console.error("[scheduled-emails:run]", err)
    }
  }

  return Response.json({
    emails,
    vendors: vendors.length,
    vendorAlerts: vendorTotals,
    vendorFailures,
    facilities: facilities.length,
    created,
    updated,
    resolved,
    failures,
    lifecycle,
  })
}
